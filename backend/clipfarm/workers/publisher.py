"""Воркер публикации.

Каждые несколько секунд:
1. ставит в очередь готовые ролики стримеров в режиме «Авто»;
2. запускает публикации, у которых наступило время (не больше одной на аккаунт одновременно);
3. опрашивает статус уже загруженных роликов.

Состояние полностью в БД, поэтому переживает перезапуск: прерванные загрузки
возвращаются в очередь (TikTok выдаёт новый upload_url на каждую попытку).
"""

from __future__ import annotations

import asyncio
import logging
from datetime import timedelta
from pathlib import Path

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from ..db import Database, utcnow
from ..models import (
    Account,
    AccountStatus,
    Publication,
    PublicationStatus,
    Task,
    TaskKind,
    TaskStatus,
)
from ..platforms.base import ErrorKind, PlatformError
from ..platforms.tiktok import fail_reason_text, pick_privacy
from ..schemas import TikTokAccountSettings
from ..services.accounts import AccountService, NotConfigured
from ..services.publishing import auto_schedule, sync_clip_status

log = logging.getLogger("clipfarm.publisher")

RETRY_DELAYS_MIN = [1, 5, 15, 60, 180]
STATUS_POLL_S = 10
PROCESSING_TIMEOUT = timedelta(hours=3)


class PublisherWorker:
    def __init__(self, db: Database, accounts: AccountService, *, interval_s: float = 5.0, max_parallel: int = 2) -> None:
        self.db = db
        self.accounts = accounts
        self.interval_s = interval_s
        self._sem = asyncio.Semaphore(max_parallel)
        self._running: set[int] = set()  # id публикаций в работе
        self._busy_accounts: set[int] = set()
        self._stop = asyncio.Event()
        self._task: asyncio.Task | None = None
        self._jobs: set[asyncio.Task] = set()
        self._loop_ref: asyncio.AbstractEventLoop | None = None

    # ---------- жизненный цикл ----------

    def recover(self) -> int:
        """Загрузка, прерванная рестартом, не может быть продолжена — повторяем с начала."""
        with self.db.session() as s:
            res = s.execute(
                update(Publication)
                .where(Publication.status == PublicationStatus.UPLOADING)
                .values(status=PublicationStatus.SCHEDULED, progress=0, next_attempt_at=None,
                        note="Повтор после перезапуска приложения")
            )
            return res.rowcount or 0

    def start(self) -> None:
        n = self.recover()
        if n:
            log.warning("Возвращено в очередь прерванных загрузок: %d", n)
        self._stop.clear()
        self._loop_ref = asyncio.get_running_loop()
        self._task = asyncio.create_task(self._loop(), name="publisher")

    async def stop(self) -> None:
        self._stop.set()
        if self._task:
            await self._task
        if self._jobs:
            await asyncio.wait(self._jobs, timeout=10)

    async def _loop(self) -> None:
        while not self._stop.is_set():
            try:
                await self.tick()
            except Exception:
                log.exception("Ошибка цикла публикации")
            try:
                await asyncio.wait_for(self._stop.wait(), timeout=self.interval_s)
            except asyncio.TimeoutError:
                pass

    def wake(self) -> None:
        """Пинок из API («Опубликовать сейчас»), чтобы не ждать следующего тика."""
        loop = self._loop_ref
        if loop and self._task and not self._stop.is_set():
            # вызывается из потоков пула FastAPI — только через threadsafe
            loop.call_soon_threadsafe(lambda: asyncio.ensure_future(self.tick()))

    async def tick(self) -> None:
        due_upload, due_poll = await asyncio.to_thread(self._collect)
        for pid, acc_id in due_upload:
            self._spawn(pid, acc_id, self._do_upload)
        for pid, acc_id in due_poll:
            self._spawn(pid, None, self._do_poll)

    def _spawn(self, pub_id: int, account_id: int | None, fn) -> None:
        if pub_id in self._running or (account_id is not None and account_id in self._busy_accounts):
            return
        self._running.add(pub_id)
        if account_id is not None:
            self._busy_accounts.add(account_id)

        async def run() -> None:
            try:
                async with self._sem:
                    await asyncio.to_thread(fn, pub_id)
            except Exception:
                log.exception("Сбой публикации #%d", pub_id)
            finally:
                self._running.discard(pub_id)
                if account_id is not None:
                    self._busy_accounts.discard(account_id)

        t = asyncio.create_task(run())
        self._jobs.add(t)
        t.add_done_callback(self._jobs.discard)

    def _collect(self) -> tuple[list[tuple[int, int]], list[tuple[int, int]]]:
        now = utcnow()
        with self.db.session() as s:
            if auto_schedule(s):
                s.flush()
            upload = s.execute(
                select(Publication.id, Publication.account_id)
                .join(Account, Account.id == Publication.account_id)
                .where(
                    Publication.status == PublicationStatus.SCHEDULED,
                    Publication.scheduled_at <= now,
                    (Publication.next_attempt_at.is_(None)) | (Publication.next_attempt_at <= now),
                    Account.status == AccountStatus.OK,
                )
                .order_by(Publication.scheduled_at)
                .limit(20)
            ).all()
            poll = s.execute(
                select(Publication.id, Publication.account_id).where(
                    Publication.status == PublicationStatus.PROCESSING,
                    (Publication.next_attempt_at.is_(None)) | (Publication.next_attempt_at <= now),
                ).limit(20)
            ).all()
        # не больше одной загрузки на аккаунт за тик
        seen: set[int] = set()
        uniq = []
        for pid, aid in upload:
            if aid not in seen:
                seen.add(aid)
                uniq.append((pid, aid))
        return uniq, [tuple(x) for x in poll]

    # ---------- шаги ----------

    def _touch_task(self, s: Session, streamer_id: int, status: TaskStatus, error: str | None = None) -> None:
        t = s.scalar(select(Task).where(Task.streamer_id == streamer_id, Task.kind == TaskKind.PUBLISH))
        if t:
            t.status = status
            t.last_run_at = t.heartbeat_at = utcnow()
            t.last_error = error

    def _do_upload(self, pub_id: int) -> None:
        with self.db.session() as s:
            pub = s.get(Publication, pub_id)
            if pub is None or pub.status != PublicationStatus.SCHEDULED:
                return
            clip, acc = pub.clip, pub.account
            sid = clip.streamer_id
            pub.status = PublicationStatus.UPLOADING
            pub.attempts += 1
            pub.started_at = utcnow()
            pub.progress = 0
            pub.error = None
            self._touch_task(s, sid, TaskStatus.RUNNING)
            sync_clip_status(clip)
            s.commit()
            log.info("Публикация «%s» → %s (попытка %d)", clip.title or f"#{clip.id}", acc.display_name, pub.attempts,
                     extra={"streamer_id": sid})
            try:
                self._upload_tiktok(s, pub)
            except NotConfigured as e:
                self._fail(s, pub, str(e), retry=False)
            except PlatformError as e:
                self._handle_error(s, pub, e)
            except OSError as e:
                self._fail(s, pub, f"Файл недоступен: {e}", retry=False)
            finally:
                sync_clip_status(clip)
                self._touch_task(s, sid, TaskStatus.ERROR if pub.status == PublicationStatus.FAILED else TaskStatus.IDLE,
                                 pub.error if pub.status == PublicationStatus.FAILED else None)

    def _upload_tiktok(self, s: Session, pub: Publication, *, _retried_auth: bool = False) -> None:
        clip, acc = pub.clip, pub.account
        path = Path(clip.file_path or "")
        if not path.is_file():
            raise OSError(f"нет файла {path}")
        client = self.accounts.tiktok()
        token = self.accounts.access_token(s, acc)
        cfg = TikTokAccountSettings.model_validate(acc.settings or {})
        direct = cfg.post_mode == "direct"
        post_info = None
        try:
            if direct:
                info = client.creator_info(token)
                acc.creator_info = info
                max_dur = info.get("max_video_post_duration_sec")
                if max_dur and clip.duration_s and clip.duration_s > max_dur:
                    raise PlatformError(ErrorKind.FATAL, "duration",
                                        f"Ролик {clip.duration_s:.0f} с длиннее допустимых для аккаунта {max_dur} с")
                privacy = pick_privacy(cfg.privacy_level, info.get("privacy_level_options") or [])
                pub.privacy_level = privacy
                post_info = {
                    "title": clip.caption(),
                    "privacy_level": privacy,
                    "disable_comment": cfg.disable_comment or bool(info.get("comment_disabled")),
                    "disable_duet": cfg.disable_duet or bool(info.get("duet_disabled")),
                    "disable_stitch": cfg.disable_stitch or bool(info.get("stitch_disabled")),
                    "video_cover_timestamp_ms": cfg.cover_timestamp_ms,
                    "is_aigc": cfg.is_aigc,
                }
            publish_id, upload_url, chunk, count = client.init_upload(token, path.stat().st_size, direct=direct,
                                                                      post_info=post_info)
        except PlatformError as e:
            if e.kind == ErrorKind.AUTH and not _retried_auth:
                self.accounts.access_token(s, acc, force_refresh=True)
                return self._upload_tiktok(s, pub, _retried_auth=True)
            raise
        pub.external_id = publish_id
        s.commit()

        last = [0.0]

        def progress(p: float) -> None:
            if p - last[0] >= 0.05 or p >= 1:
                last[0] = p
                s.execute(update(Publication).where(Publication.id == pub.id).values(progress=round(p, 3)))
                s.commit()

        client.upload_file(upload_url, path, chunk, count, on_progress=progress)
        s.refresh(pub)
        pub.status = PublicationStatus.PROCESSING
        pub.progress = 1
        pub.next_attempt_at = utcnow() + timedelta(seconds=5)
        s.commit()

    def _do_poll(self, pub_id: int) -> None:
        with self.db.session() as s:
            pub = s.get(Publication, pub_id)
            if pub is None or pub.status != PublicationStatus.PROCESSING or not pub.external_id:
                return
            clip, acc = pub.clip, pub.account
            try:
                token = self.accounts.access_token(s, acc)
                d = self.accounts.tiktok().fetch_status(token, pub.external_id)
            except (PlatformError, NotConfigured) as e:
                if isinstance(e, PlatformError) and e.kind == ErrorKind.FATAL:
                    self._fail(s, pub, str(e), retry=False)
                else:
                    pub.next_attempt_at = utcnow() + timedelta(minutes=1)
                sync_clip_status(clip)
                return
            status = d.get("status")
            if status == "PUBLISH_COMPLETE":
                ids = d.get("publicaly_available_post_id") or d.get("publicly_available_post_id") or []
                pub.post_id = str(ids[0]) if ids else None
                if pub.post_id and acc.username:
                    pub.url = f"https://www.tiktok.com/@{acc.username}/video/{pub.post_id}"
                elif acc.username:
                    pub.url = f"https://www.tiktok.com/@{acc.username}"
                if not ids:
                    pub.note = ("Опубликовано приватно («Только я»)" if pub.privacy_level == "SELF_ONLY"
                                else "Опубликовано; ссылка появится после модерации TikTok")
                self._done(s, pub)
            elif status == "SEND_TO_USER_INBOX":
                pub.note = "Отправлено в черновики TikTok — откройте приложение TikTok, чтобы опубликовать"
                self._done(s, pub)
            elif status == "FAILED":
                self._fail(s, pub, fail_reason_text(d.get("fail_reason")), retry=False)
            else:
                if pub.started_at and utcnow() - pub.started_at > PROCESSING_TIMEOUT:
                    self._fail(s, pub, "TikTok слишком долго обрабатывает видео", retry=False)
                else:
                    pub.next_attempt_at = utcnow() + timedelta(seconds=STATUS_POLL_S)
            sync_clip_status(clip)

    # ---------- итоги ----------

    def _done(self, s: Session, pub: Publication) -> None:
        pub.status = PublicationStatus.PUBLISHED
        pub.finished_at = utcnow()
        pub.error = None
        pub.next_attempt_at = None
        log.info("Опубликовано в TikTok (%s): «%s»%s", pub.account.display_name, pub.clip.title or f"#{pub.clip_id}",
                 f" — {pub.url}" if pub.url else "", extra={"streamer_id": pub.clip.streamer_id, "event": "publish_ok", "ref": pub.clip_id})

    def _handle_error(self, s: Session, pub: Publication, e: PlatformError) -> None:
        if e.kind == ErrorKind.AUTH:
            # аккаунт помечен EXPIRED в AccountService; публикация подождёт повторного входа
            pub.status = PublicationStatus.SCHEDULED
            pub.error = str(e)
            pub.next_attempt_at = utcnow() + timedelta(minutes=5)
            log.error("Публикация #%d ждёт повторного входа в аккаунт: %s", pub.id, e,
                      extra={"streamer_id": pub.clip.streamer_id})
            return
        self._fail(s, pub, str(e), retry=e.kind == ErrorKind.RETRY)

    def _fail(self, s: Session, pub: Publication, msg: str, *, retry: bool) -> None:
        pub.error = msg
        pub.progress = 0
        if retry and pub.attempts < len(RETRY_DELAYS_MIN) + 1:
            delay = RETRY_DELAYS_MIN[min(pub.attempts - 1, len(RETRY_DELAYS_MIN) - 1)]
            pub.status = PublicationStatus.SCHEDULED
            pub.next_attempt_at = utcnow() + timedelta(minutes=delay)
            log.warning("Публикация #%d: %s — повтор через %d мин", pub.id, msg, delay,
                        extra={"streamer_id": pub.clip.streamer_id})
            return
        pub.status = PublicationStatus.FAILED
        pub.finished_at = utcnow()
        log.error("Не удалось опубликовать «%s» в %s: %s", pub.clip.title or f"#{pub.clip_id}",
                  pub.account.display_name, msg, extra={"streamer_id": pub.clip.streamer_id, "event": "publish_failed", "ref": pub.clip_id})
