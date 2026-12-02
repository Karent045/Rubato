"""Запись стримов.

Каждые 60 с проверяем через Twitch Helix, кто в эфире. Для эфира запускаем сессию записи:
streamlink (как библиотека, без отдельного процесса) читает поток → ffmpeg режет его на куски
по 10 минут (login_YYYYMMDD_HHMMSS.ts) без перекодирования. Как только кусок закончен, он
попадает в БД и уходит в анализ — монтаж начинается ещё до конца стрима. Параллельно пишется чат.
"""

from __future__ import annotations

import asyncio
import csv
import logging
import os
import subprocess
import threading
import time
from collections.abc import Callable
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import BinaryIO

from sqlalchemy import select

from ..config import Paths
from ..db import Database, utcnow
from ..models import (
    Recording,
    RecordingStatus,
    RecordMode,
    Streamer,
    Task,
    TaskKind,
    TaskStatus,
)
from ..schemas import EditSettings
from ..services import media, settings_store
from ..services.moments import TwitchService
from ..twitch.chat import ChatHub
from ..twitch.helix import TwitchError

log = logging.getLogger("clipfarm.recorder")
_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)

Opener = Callable[[str], BinaryIO]


def streamlink_opener(url: str) -> BinaryIO:
    """Открыть поток через streamlink (лучшее качество). Twitch-реклама вырезается streamlink-ом."""
    from streamlink import Streamlink

    session = Streamlink()
    session.set_option("stream-timeout", 60)
    session.set_option("hls-live-edge", 3)
    streams = session.streams(url)
    if not streams:
        raise OfflineError("Поток недоступен (стрим закончился или канал закрыт)")
    return streams[pick_quality(streams, RECORD_QUALITY[0])].open()  # type: ignore[return-value]


# Качество записи: best / 1080p / 720p / 480p; auto — 720p на слабом сервере (в 2 раза меньше места и CPU)
RECORD_QUALITY = ["auto"]


def pick_quality(streams, want: str) -> str:
    from ..services.media import low_power

    if want == "auto":
        want = "720p" if low_power() else "best"
    prefs = {
        "1080p": ["1080p60", "1080p", "936p60", "900p60", "best"],
        "720p": ["720p", "720p60", "best"],
        "480p": ["480p", "480p30", "360p", "worst"],
    }.get(want, ["best"])
    return next((q for q in prefs if q in streams), "best")


class OfflineError(Exception):
    pass


class RecordingSession(threading.Thread):
    def __init__(self, *, db: Database, ffmpeg: str, streamer_id: int, login: str, url: str, kind: str,
                 stream_id: str, out_dir: Path, segment_s: int, opener: Opener, title: str = "", game: str = "",
                 chat_path: Path | None = None, retention_h: int | None = None) -> None:
        super().__init__(daemon=True, name=f"rec-{login}")
        self.db, self.ffmpeg = db, ffmpeg
        self.streamer_id, self.login, self.url, self.kind = streamer_id, login, url, kind
        self.stream_id, self.out_dir, self.segment_s = stream_id, out_dir, segment_s
        self.opener, self.title, self.game = opener, title, game
        self.chat_path, self.retention_h = chat_path, retention_h
        self._stop = threading.Event()
        self._fd: BinaryIO | None = None
        self.bytes = 0
        self.segments = 0
        self.started = time.time()
        self.error: str | None = None
        self.finished = False

    def stop(self) -> None:
        self._stop.set()
        fd = self._fd
        if fd is not None:
            try:
                fd.close()
            except Exception:
                pass

    def _status(self) -> dict:
        return {"recording": True, "kind": self.kind, "since": self.started, "bytes": self.bytes,
                "segments": self.segments, "url": self.url}

    def run(self) -> None:
        self.out_dir.mkdir(parents=True, exist_ok=True)
        list_csv = self.out_dir / f".{self.login}_{int(self.started)}_segments.csv"
        # ffmpeg пишет во временные файлы с номером; готовый кусок переименовывается в
        # login_YYYYMMDD_HHMMSS.ts по времени его начала (при быстрой закачке VOD время «стрима», не настенное)
        tmp_prefix = f".{self.login}_{int(self.started)}_"
        pattern = str(self.out_dir / f"{tmp_prefix}%05d.ts")
        proc = None
        seen: set[str] = set()
        try:
            self._fd = self.opener(self.url)
            t0 = time.time()  # момент, которому соответствует 0 с записи
            proc = subprocess.Popen(
                [self.ffmpeg, "-hide_banner", "-loglevel", "error", "-fflags", "+genpts", "-i", "pipe:0", "-map", "0",
                 "-c", "copy", "-f", "segment", "-segment_time", str(self.segment_s), "-reset_timestamps", "1",
                 "-segment_list", str(list_csv), "-segment_list_type", "csv", pattern],
                stdin=subprocess.PIPE, stderr=subprocess.PIPE, creationflags=_NO_WINDOW,
            )
            last_check = 0.0
            while not self._stop.is_set():
                chunk = self._fd.read(256 * 1024)
                if not chunk:
                    break
                proc.stdin.write(chunk)  # type: ignore[union-attr]
                self.bytes += len(chunk)
                if time.time() - last_check > 2:
                    last_check = time.time()
                    self._collect(list_csv, t0, seen)
        except OfflineError as e:
            self.error = str(e)
        except Exception as e:
            if not self._stop.is_set():
                self.error = f"{e.__class__.__name__}: {e}"
                log.error("Запись %s прервалась: %s", self.login, self.error)
        finally:
            if proc:
                try:
                    proc.stdin.close()  # type: ignore[union-attr]
                except Exception:
                    pass
                try:
                    proc.wait(timeout=60)
                except subprocess.TimeoutExpired:
                    proc.kill()
                if proc.returncode not in (0, None) and not self.error and self.bytes:
                    err = proc.stderr.read().decode(errors="replace")[-300:] if proc.stderr else ""
                    log.warning("ffmpeg записи %s: %s", self.login, err)
                if self.bytes:
                    self._collect(list_csv, t0, seen)  # последний кусок дописан при закрытии
            try:
                if self._fd:
                    self._fd.close()
            except Exception:
                pass
            list_csv.unlink(missing_ok=True)
            self.finished = True

    def _collect(self, list_csv: Path, t0: float, seen: set[str]) -> None:
        if not list_csv.is_file():
            return
        try:
            rows = list(csv.reader(list_csv.read_text(encoding="utf-8", errors="replace").splitlines()))
        except OSError:
            return
        for row in rows:
            if len(row) < 3 or row[0] in seen:
                continue
            seen.add(row[0])
            tmp_path = self.out_dir / row[0]
            try:
                start, end = float(row[1]), float(row[2])
            except ValueError:
                continue
            if not tmp_path.is_file():
                continue
            if end - start < 1:
                tmp_path.unlink(missing_ok=True)
                continue
            self.segments += 1
            started = datetime.fromtimestamp(t0 + start, tz=timezone.utc)
            name = f"{self.login}_{started.astimezone().strftime('%Y%m%d_%H%M%S')}.ts"
            path = self.out_dir / name
            k = 1
            while path.exists():  # на случай повторного запуска в ту же секунду
                path = self.out_dir / name.replace(".ts", f"_{k}.ts")
                k += 1
            os.replace(tmp_path, path)
            with self.db.session() as s:
                rec = Recording(
                    streamer_id=self.streamer_id, stream_id=self.stream_id, segment_index=self.segments - 1,
                    file_path=str(path), chat_path=str(self.chat_path) if self.chat_path else None,
                    started_at=started, duration_s=round(end - start, 2), size_bytes=path.stat().st_size,
                    status=RecordingStatus.DONE, kind=self.kind, stream_title=self.title[:300], game=self.game[:120],
                    delete_after=utcnow() + timedelta(hours=self.retention_h) if self.retention_h else None,
                )
                s.add(rec)
            log.info("Записан кусок %s (%.0f с)", path.name, end - start, extra={"streamer_id": self.streamer_id})


class RecorderWorker:
    def __init__(self, db: Database, paths: Paths, twitch: TwitchService, *, poll_s: float = 60,
                 opener: Opener = streamlink_opener, chat: ChatHub | None = None, segment_s: int = 600) -> None:
        self.db, self.paths, self.twitch = db, paths, twitch
        self.poll_s, self.opener, self.segment_s = poll_s, opener, segment_s
        self.chat = chat if chat is not None else ChatHub()
        self.sessions: dict[int, RecordingSession] = {}
        self._stop = asyncio.Event()
        self._task: asyncio.Task | None = None
        self._last_cleanup = 0.0
        self._wake = asyncio.Event()

    def start(self) -> None:
        self._stop.clear()
        self._task = asyncio.create_task(self._loop(), name="recorder")

    async def stop(self) -> None:
        self._stop.set()
        self._wake.set()
        for sess in list(self.sessions.values()):
            sess.stop()
        for sess in list(self.sessions.values()):
            await asyncio.to_thread(sess.join, 30)
        await self.chat.stop()
        if self._task:
            await self._task

    def wake(self) -> None:
        self._wake.set()

    async def _loop(self) -> None:
        while not self._stop.is_set():
            try:
                await self.tick()
            except Exception:
                log.exception("Ошибка цикла записи")
            self._wake.clear()
            try:
                await asyncio.wait_for(self._wake.wait(), timeout=self.poll_s)
            except asyncio.TimeoutError:
                pass

    def status(self, streamer_id: int) -> dict | None:
        sess = self.sessions.get(streamer_id)
        if not sess:
            return None
        d = sess._status()
        d["chat_messages"] = self.chat.count(sess.login) if sess.kind == "live" else 0
        return d

    # ---------- основной цикл ----------

    async def tick(self) -> None:
        # завершившиеся сессии
        for sid, sess in list(self.sessions.items()):
            if sess.finished:
                del self.sessions[sid]
                if sess.kind == "live":
                    await self.chat.part(sess.login)
                await asyncio.to_thread(self._mark_task, sid, None, sess.error)
                log.info("Запись %s завершена: %d кусков%s", sess.login, sess.segments,
                         f" ({sess.error})" if sess.error else "", extra={"streamer_id": sid})

        want = await asyncio.to_thread(self._wanted)
        helix = self.twitch.helix()
        live: dict = {}
        if want and helix:
            try:
                await asyncio.to_thread(self._fill_profiles, helix, want)
                live = await asyncio.to_thread(helix.live, [w["login"] for w in want])
            except TwitchError as e:
                log.warning("Twitch: %s", e)
                for w in want:
                    await asyncio.to_thread(self._mark_task, w["id"], None, str(e), error=True)
                return
        elif want:
            for w in want:
                await asyncio.to_thread(self._mark_task, w["id"], None, "Не заданы ключи Twitch API (Настройки)", error=True)

        wanted_ids = {w["id"] for w in want}
        for w in want:
            info = live.get(w["login"])
            sess = self.sessions.get(w["id"])
            await asyncio.to_thread(self._mark_task, w["id"], info, None)
            if info and not sess:
                await self._start_live(w, info)
        # запись выключили — останавливаем (VOD докачивается)
        for sid, sess in list(self.sessions.items()):
            if sess.kind == "live" and sid not in wanted_ids:
                sess.stop()

        if time.time() - self._last_cleanup > 180:
            self._last_cleanup = time.time()
            await asyncio.to_thread(self.cleanup)

    def _wanted(self) -> list[dict]:
        out = []
        with self.db.session() as s:
            for st in s.scalars(select(Streamer).where(Streamer.enabled.is_(True), Streamer.record_enabled.is_(True))):
                es = EditSettings.model_validate(st.edit_settings or {})
                if st.stop_record_with_edit and not st.edit_enabled:
                    continue
                out.append({"id": st.id, "login": st.login, "mode": st.record_mode, "retention": st.backup_retention_hours,
                            "display": st.display_name, "lang": es.language})
        return out

    def _fill_profiles(self, helix, want: list[dict]) -> None:
        with self.db.session() as s:
            missing = [st for st in s.scalars(select(Streamer).where(Streamer.id.in_([w["id"] for w in want])))
                       if not st.twitch_user_id or not st.avatar_url]
            if not missing:
                return
            users = helix.users([st.login for st in missing])
            for st in missing:
                u = users.get(st.login)
                if u:
                    st.twitch_user_id = u["id"]
                    st.avatar_url = u.get("profile_image_url") or st.avatar_url
                    if st.display_name == st.login:
                        st.display_name = u.get("display_name") or st.display_name

    def _mark_task(self, sid: int, info, message: str | None, *, error: bool = False) -> None:
        from sqlalchemy.exc import OperationalError

        try:
            self._mark_task_inner(sid, info, message, error=error)
        except OperationalError as e:  # база занята монтажом — отметимся на следующем круге, запись не трогаем
            log.debug("heartbeat записи отложен: %s", e)

    def _mark_task_inner(self, sid: int, info, message: str | None, *, error: bool = False) -> None:
        is_err = error
        with self.db.session() as s:
            t = s.scalar(select(Task).where(Task.streamer_id == sid, Task.kind == TaskKind.RECORD))
            if not t:
                return
            now = utcnow()
            t.last_run_at = now
            t.heartbeat_at = now
            prog = dict(t.progress or {})
            if info is not None:
                prog["live"] = {"title": info.title, "game": info.game, "viewers": info.viewers,
                                "started_at": info.started_at.isoformat(), "stream_id": info.id}
            elif not is_err:
                prog.pop("live", None)
            rec = self.status(sid)
            if rec:
                prog["session"] = rec
            else:
                prog.pop("session", None)
            t.progress = prog
            if is_err:
                t.status, t.last_error = TaskStatus.ERROR, message
            else:
                t.status = TaskStatus.RUNNING if rec else TaskStatus.IDLE
                t.last_error = message if message and not rec else None

    async def _start_live(self, w: dict, info) -> None:
        ff = media.find_tool("ffmpeg", self.paths)
        if not ff:
            await asyncio.to_thread(self._mark_task, w["id"], info, "Не найден ffmpeg", error=True)
            return
        out_dir = await asyncio.to_thread(self._rec_dir, w["login"])
        stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        chat_path = out_dir / f"{w['login']}_{stamp}_chat.jsonl"
        await self.chat.join(w["login"], chat_path)
        sess = RecordingSession(
            db=self.db, ffmpeg=ff, streamer_id=w["id"], login=w["login"], url=f"https://twitch.tv/{w['login']}",
            kind="live", stream_id=info.id, out_dir=out_dir, segment_s=self.segment_s, opener=self.opener,
            title=info.title, game=info.game, chat_path=chat_path,
            retention_h=w["retention"] if w["mode"] == RecordMode.BACKUP else None,
        )
        self.sessions[w["id"]] = sess
        sess.start()
        log.info("%s в эфире: «%s» — запись началась", w["display"], info.title,
                 extra={"streamer_id": w["id"], "event": "stream_live"})

    def _rec_dir(self, login: str) -> Path:
        with self.db.session() as s:
            rec_dir, _ = settings_store.effective_dirs(settings_store.load_settings(s), self.paths)
        d = rec_dir / login
        d.mkdir(parents=True, exist_ok=True)
        return d

    def start_vod(self, streamer_id: int, login: str, url: str) -> None:
        """Скачать запись прошедшего стрима (VOD) по ссылке и отправить в анализ."""
        if streamer_id in self.sessions:
            raise RuntimeError("Для этого стримера уже идёт запись")
        ff = media.find_tool("ffmpeg", self.paths)
        if not ff:
            raise RuntimeError("Не найден ffmpeg")
        sess = RecordingSession(
            db=self.db, ffmpeg=ff, streamer_id=streamer_id, login=login, url=url, kind="vod",
            stream_id=f"vod-{int(time.time())}", out_dir=self._rec_dir(login), segment_s=self.segment_s,
            opener=self.opener,
        )
        self.sessions[streamer_id] = sess
        sess.start()
        log.info("Скачивание VOD %s", url, extra={"streamer_id": streamer_id})

    def stop_session(self, streamer_id: int) -> bool:
        sess = self.sessions.get(streamer_id)
        if not sess:
            return False
        sess.stop()
        return True

    # ---------- автоочистка ----------

    def cleanup(self) -> int:
        """Резервные записи — после срока хранения; при нехватке места — сначала нарезанные, потом самые старые
        не нарезанные (сервер не успел их разобрать — лучше потерять старое, чем упасть с полным диском)."""
        import shutil

        removed = 0
        with self.db.session() as s:
            cfg = settings_store.load_settings(s)
            RECORD_QUALITY[0] = cfg.record_quality
            now = utcnow()
            for r in s.scalars(select(Recording).where(Recording.delete_after.is_not(None), Recording.delete_after < now,
                                                       Recording.status == RecordingStatus.PROCESSED)):
                removed += self._delete_files(r)
            # ошибочные части старше 3 ч уже никто не разберёт
            for r in s.scalars(select(Recording).where(Recording.status == RecordingStatus.ERROR,
                                                       Recording.started_at < now - timedelta(hours=3))):
                removed += self._delete_files(r)
            try:
                du = shutil.disk_usage(self.paths.root)
                limit = min(cfg.disk_limit_gb * 1024 ** 3, int(du.total * 0.6))
                min_free = max(2 * 1024 ** 3, int(du.total * 0.1))
                free = du.free
            except OSError:
                limit, min_free, free = cfg.disk_limit_gb * 1024 ** 3, 0, 1 << 62
            rows = list(s.scalars(select(Recording).where(Recording.status.in_(
                (RecordingStatus.DONE, RecordingStatus.PROCESSED, RecordingStatus.ERROR))).order_by(Recording.started_at)))
            sizes = {r.id: (Path(r.file_path).stat().st_size if r.file_path and Path(r.file_path).is_file() else 0)
                     for r in rows}
            total = sum(sizes.values())
            dropped_new = 0
            for want in (RecordingStatus.PROCESSED, RecordingStatus.ERROR, RecordingStatus.DONE):
                for r in rows:
                    if total <= limit * 0.9 and free >= min_free:
                        break
                    if r.status != want or r.status == RecordingStatus.DELETED:
                        continue
                    if want == RecordingStatus.DONE and r.started_at > now - timedelta(minutes=30):
                        continue  # свежие части не трогаем — их сейчас будут резать
                    total -= sizes[r.id]
                    free += sizes[r.id]
                    removed += self._delete_files(r)
                    dropped_new += want == RecordingStatus.DONE
            if dropped_new:
                log.warning("Мало места: удалено %d старых частей, которые сервер не успел нарезать. "
                            "Уменьшите число стримеров или «роликов в час»", dropped_new, extra={"event": "disk_low"})
        if removed:
            log.info("Автоочистка: удалено записей %d", removed)
        return removed

    @staticmethod
    def _delete_files(r: Recording) -> int:
        try:
            if r.file_path:
                Path(r.file_path).unlink(missing_ok=True)
        except OSError:
            return 0
        r.status = RecordingStatus.DELETED
        return 1


def dir_size(p: Path) -> int:
    total = 0
    for root, _, files in os.walk(p):
        for f in files:
            try:
                total += (Path(root) / f).stat().st_size
            except OSError:
                pass
    return total
