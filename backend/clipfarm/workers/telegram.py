"""Telegram-бот Clip Farm: уведомления, готовые ролики с кнопками и управление с телефона.

Работает через long polling (getUpdates) — не нужен ни белый IP, ни вебхук: бот живёт
прямо в приложении. Токен — секрет `telegram_bot_token` (от @BotFather). Привязка:
в настройках нажимают «Привязать», бот получает /start <код> — чат запоминается.
Команды принимаются только из привязанного чата.
"""

from __future__ import annotations

import asyncio
import logging
import secrets as pysecrets
import time
from collections.abc import Callable
from datetime import timedelta
from pathlib import Path
from typing import Any

import httpx
from sqlalchemy import func, select

from ..db import Database, utcnow
from ..models import (
    Clip,
    ClipStatus,
    LogEntry,
    Marker,
    Publication,
    PublicationStatus,
    Streamer,
)
from ..secrets import SecretStore
from ..services import clip_ops, settings_store
from ..services.publishing import PublishError

log = logging.getLogger("clipfarm.telegram")

API = "https://api.telegram.org"
MAX_VIDEO = 49 * 1024 * 1024  # Bot API: до 50 МБ на загрузку

NOTIFY = {
    "stream_live": "🔴",
    "moments_found": "✂️",
    "render_failed": "⚠️",
    "publish_ok": "✅",
    "publish_failed": "❌",
    "account_expired": "🔑",
    "marker": "📍",
    "disk_low": "💾",
}

HELP = (
    "<b>Clip Farm</b> 🎬\n"
    "/status — что происходит сейчас\n"
    "/clips — последние готовые ролики\n"
    "/clip — «Клип сейчас!»: отметить момент в эфире\n"
    "/queue — очередь публикаций\n"
    "/mute и /unmute — тихий режим уведомлений"
)


def _esc(s: str) -> str:
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


class TelegramWorker:
    def __init__(
        self,
        db: Database,
        paths,
        secrets: SecretStore,
        *,
        is_live: Callable[[int], bool] = lambda sid: False,
        wake_publisher: Callable[[], None] = lambda: None,
        transport: httpx.AsyncBaseTransport | None = None,
        poll_timeout: int = 25,
    ) -> None:
        self.db, self.paths, self.secrets = db, paths, secrets
        self.is_live, self.wake_publisher = is_live, wake_publisher
        self.transport, self.poll_timeout = transport, poll_timeout
        self.link_code: str | None = None
        self.link_expires = 0.0
        self.bot_username: str | None = None
        self.last_error: str | None = None
        self._offset = 0
        self._cursor: int | None = None
        self._muted = False
        self._token: str | None = None
        self._http: httpx.AsyncClient | None = None
        self._tasks: list[asyncio.Task] = []
        self._stop = asyncio.Event()

    # ---------- жизненный цикл ----------

    def start(self) -> None:
        self._tasks = [asyncio.create_task(self._poll_loop(), name="tg-poll"),
                       asyncio.create_task(self._notify_loop(), name="tg-notify")]

    async def stop(self) -> None:
        self._stop.set()
        for t in self._tasks:
            t.cancel()
        await asyncio.gather(*self._tasks, return_exceptions=True)
        if self._http:
            await self._http.aclose()

    def _client(self) -> httpx.AsyncClient:
        if self._http is None:
            self._http = httpx.AsyncClient(timeout=httpx.Timeout(20, read=self.poll_timeout + 15), transport=self.transport)
        return self._http

    def _settings(self):
        with self.db.session() as s:
            return settings_store.load_settings(s)

    def _save_chat(self, chat_id: str | None) -> None:
        with self.db.session() as s:
            st = settings_store.load_settings(s)
            st.telegram_chat_id = chat_id
            st.telegram_enabled = chat_id is not None
            settings_store.save_settings(s, st)
            s.commit()

    async def call(self, method: str, data: dict | None = None, files: dict | None = None) -> Any:
        token = self._token or self.secrets.get("telegram_bot_token")
        if not token:
            raise RuntimeError("Не задан токен бота")
        r = await self._client().post(f"{API}/bot{token}/{method}", data=data if files else None,
                                      json=None if files else (data or {}), files=files)
        try:
            body = r.json()
        except ValueError:
            raise RuntimeError(f"Telegram: HTTP {r.status_code}") from None
        if not body.get("ok"):
            raise RuntimeError(f"Telegram: {body.get('description') or r.status_code}")
        return body["result"]

    # ---------- привязка ----------

    async def begin_link(self) -> dict:
        me = await self.call("getMe")
        self.bot_username = me.get("username")
        self.link_code = pysecrets.token_hex(4)
        self.link_expires = time.monotonic() + 600
        return {"bot": self.bot_username, "code": self.link_code,
                "url": f"https://t.me/{self.bot_username}?start={self.link_code}"}

    # ---------- приём команд ----------

    async def _poll_loop(self) -> None:
        while not self._stop.is_set():
            token = self.secrets.get("telegram_bot_token")
            if not token:
                self._token = None
                await self._sleep(10)
                continue
            if token != self._token:
                self._token, self._offset = token, 0
            try:
                updates = await self.call("getUpdates", {"offset": self._offset, "timeout": self.poll_timeout,
                                                         "allowed_updates": ["message", "callback_query"]})
                self.last_error = None
                for u in updates:
                    self._offset = max(self._offset, u["update_id"] + 1)
                    try:
                        await self._handle(u)
                    except Exception as e:  # одна кривая команда не роняет бота
                        log.warning("Telegram: ошибка обработки: %s", e)
            except asyncio.CancelledError:
                raise
            except Exception as e:
                if str(e) != self.last_error:
                    log.warning("Telegram недоступен: %s", e)
                self.last_error = str(e)
                await self._sleep(15)

    async def _sleep(self, s: float) -> None:
        try:
            await asyncio.wait_for(self._stop.wait(), s)
        except asyncio.TimeoutError:
            pass

    async def _handle(self, u: dict) -> None:
        chat_id = self._settings().telegram_chat_id
        if "callback_query" in u:
            cq = u["callback_query"]
            if str(cq["message"]["chat"]["id"]) != chat_id:
                return
            text = await self._on_button(cq.get("data", ""))
            await self.call("answerCallbackQuery", {"callback_query_id": cq["id"], "text": text[:190]})
            return
        msg = u.get("message") or {}
        text = (msg.get("text") or "").strip()
        cid = str(msg.get("chat", {}).get("id", ""))
        if not text or not cid:
            return
        cmd, _, arg = text.partition(" ")
        cmd = cmd.split("@")[0].lower()
        if cmd == "/start" and arg and self.link_code and time.monotonic() < self.link_expires \
                and pysecrets.compare_digest(arg.strip(), self.link_code):
            self.link_code = None
            self._save_chat(cid)
            await self.send(cid, "🔗 Готово! Clip Farm привязан к этому чату.\n\n" + HELP)
            log.info("Telegram привязан", extra={"event": "telegram_linked"})
            return
        if cid != chat_id:
            if msg.get("chat", {}).get("type") == "private":
                await self.send(cid, "Этот бот привязан к другому чату. Привязка — в Clip Farm → Настройки → Telegram.")
            return
        reply = await self.command(cmd, arg.strip())
        if reply:
            await self.send(cid, reply)

    async def command(self, cmd: str, arg: str) -> str | None:
        if cmd in ("/start", "/help"):
            return HELP
        if cmd == "/status":
            return await asyncio.to_thread(self._status_text)
        if cmd == "/queue":
            return await asyncio.to_thread(self._queue_text)
        if cmd == "/clip":
            return await asyncio.to_thread(self.mark_now, arg, "telegram")
        if cmd == "/clips":
            ids = await asyncio.to_thread(self._recent_clip_ids)
            if not ids:
                return "Готовых роликов пока нет."
            for cid in ids:
                await self.send_clip(cid, "🎬 Готов ролик")
            return None
        if cmd == "/mute":
            self._muted = True
            return "🔕 Уведомления выключены (кроме ошибок). /unmute — включить."
        if cmd == "/unmute":
            self._muted = False
            return "🔔 Уведомления включены."
        return "Не знаю такой команды.\n\n" + HELP

    # ---------- «Клип сейчас!» ----------

    def mark_now(self, arg: str = "", source: str = "telegram") -> str:
        with self.db.session() as s:
            q = select(Streamer).where(Streamer.enabled.is_(True))
            if arg:
                q = q.where(func.lower(Streamer.login) == arg.lower().lstrip("@"))
            streamers = [st for st in s.scalars(q) if self.is_live(st.id)]
            if not streamers:
                return "Сейчас никто не в эфире." if not arg else f"{arg} сейчас не в эфире."
            for st in streamers:
                s.add(Marker(streamer_id=st.id, source=source))
                log.info("📍 Отметка «Клип сейчас!» — %s", st.display_name, extra={"streamer_id": st.id})
            s.commit()
            names = ", ".join(st.display_name for st in streamers)
            return f"📍 Отмечено: {names}. Ролик из последних ~30 секунд появится после обработки части записи (до ~12 минут)."

    # ---------- кнопки ----------

    async def _on_button(self, data: str) -> str:
        action, _, raw = data.partition(":")
        try:
            clip_id = int(raw)
        except ValueError:
            return "?"

        def work() -> str:
            with self.db.session() as s:
                c = s.get(Clip, clip_id)
                if not c:
                    return "Ролик уже удалён"
                try:
                    if action == "del":
                        clip_ops.delete_clip(s, c, self.paths)
                        s.commit()
                        return "🗑 Удалён"
                    if action == "subs":
                        if c.render_status == "rendering":
                            return "Ролик монтируется — попробуйте через минуту"
                        c.subtitles = True
                        c.render_status, c.render_progress, c.render_error = "queued", 0, None
                        s.commit()
                        return "💬 Делаю субтитры — пришлю обновлённое видео"
                    if action in ("now", "queue"):
                        n = clip_ops.publish_to_streamer_accounts(s, c, action)
                        s.commit()
                        if action == "now":
                            self.wake_publisher()
                            return "🚀 Публикуется прямо сейчас"
                        return f"📅 В очереди ({n} акк.)" if n else "Уже в очереди"
                except (clip_ops.ClipBusy, PublishError) as e:
                    return str(e)
                return "?"

        return await asyncio.to_thread(work)

    # ---------- уведомления ----------

    async def _notify_loop(self) -> None:
        while not self._stop.is_set():
            await self._sleep(3)
            try:
                st = self._settings()
                if not (st.telegram_enabled and st.telegram_chat_id and self.secrets.get("telegram_bot_token")):
                    self._cursor = None
                    continue
                await self.flush_events(st.telegram_chat_id)
            except asyncio.CancelledError:
                raise
            except Exception as e:
                log.debug("Telegram: уведомление не отправлено: %s", e)

    async def flush_events(self, chat_id: str) -> int:
        def load():
            with self.db.session() as s:
                if self._cursor is None:
                    self._cursor = s.scalar(select(func.max(LogEntry.id))) or 0
                    return []
                rows = list(s.scalars(select(LogEntry).where(LogEntry.id > self._cursor, LogEntry.event.is_not(None))
                                      .order_by(LogEntry.id).limit(20)))
                return [(r.id, r.event, r.message, r.ref, r.level) for r in rows]

        sent = 0
        for rid, ev, message, ref, level in await asyncio.to_thread(load):
            self._cursor = rid
            if ev == "render_done" and ref:
                if not self._muted:
                    await self.send_clip(ref, "🎬 Новый ролик готов", chat_id)
                    sent += 1
                continue
            icon = NOTIFY.get(ev)
            if not icon or (self._muted and level not in ("WARNING", "ERROR")):
                continue
            await self.send(chat_id, f"{icon} {_esc(message)}")
            sent += 1
        return sent

    async def send(self, chat_id: str, text: str, markup: dict | None = None) -> None:
        data: dict[str, Any] = {"chat_id": chat_id, "text": text[:4000], "parse_mode": "HTML",
                                "disable_web_page_preview": True}
        if markup:
            data["reply_markup"] = markup
        await self.call("sendMessage", data)

    async def send_clip(self, clip_id: int, header: str, chat_id: str | None = None) -> None:
        chat_id = chat_id or self._settings().telegram_chat_id
        if not chat_id:
            return

        def load():
            with self.db.session() as s:
                c = s.get(Clip, clip_id)
                if not c:
                    return None
                pubs = [p for p in c.publications if p.status != PublicationStatus.CANCELLED]
                return {
                    "title": c.title or f"Ролик #{c.id}", "streamer": c.streamer.display_name,
                    "score": c.score, "dur": c.duration_s, "file": c.file_path, "thumb": c.thumbnail_path,
                    "w": c.width, "h": c.height, "queued": bool(pubs), "has_acc": bool(c.streamer.accounts),
                    "marker": c.origin == "marker",
                    "subs": bool(c.subtitles),
                }

        info = await asyncio.to_thread(load)
        if not info:
            return
        caption = (f"<b>{header}</b>\n{_esc(info['title'])}\n"
                   f"{_esc(info['streamer'])} · {round(info['dur'] or 0)} с · оценка {round(info['score'] or 0)}"
                   + (" · 📍 по отметке" if info["marker"] else ""))
        buttons = [[{"text": "🚀 Сейчас", "callback_data": f"now:{clip_id}"},
                    {"text": "📅 В очередь", "callback_data": f"queue:{clip_id}"}],
                   [{"text": "🗑 Удалить", "callback_data": f"del:{clip_id}"}]]
        if not info["subs"]:
            buttons[1].insert(0, {"text": "💬 Субтитры", "callback_data": f"subs:{clip_id}"})
        if not info["has_acc"]:
            buttons = [buttons[1]]
            caption += "\n<i>Аккаунт для публикации не привязан к стримеру</i>"
        markup = {"inline_keyboard": buttons}
        f = Path(info["file"]) if info["file"] else None
        if f and f.is_file() and f.stat().st_size <= MAX_VIDEO:
            import json

            with f.open("rb") as fh:
                await self.call("sendVideo", {
                    "chat_id": chat_id, "caption": caption, "parse_mode": "HTML", "supports_streaming": "true",
                    "width": str(info["w"] or 1080), "height": str(info["h"] or 1920),
                    "duration": str(round(info["dur"] or 0)), "reply_markup": json.dumps(markup),
                }, files={"video": (f.name, fh, "video/mp4")})
            return
        t = Path(info["thumb"]) if info["thumb"] else None
        if t and t.is_file():
            import json

            with t.open("rb") as fh:
                await self.call("sendPhoto", {"chat_id": chat_id, "caption": caption, "parse_mode": "HTML",
                                              "reply_markup": json.dumps(markup)},
                                files={"photo": (t.name, fh, "image/jpeg")})
            return
        await self.send(chat_id, caption, markup)

    # ---------- тексты ----------

    def _recent_clip_ids(self) -> list[int]:
        with self.db.session() as s:
            return list(s.scalars(select(Clip.id).where(Clip.status == ClipStatus.RENDERED)
                                  .order_by(Clip.created_at.desc()).limit(5)))

    def _status_text(self) -> str:
        with self.db.session() as s:
            day = utcnow() - timedelta(hours=24)
            lines = ["<b>Clip Farm — статус</b>"]
            live = [st for st in s.scalars(select(Streamer).where(Streamer.enabled.is_(True))) if self.is_live(st.id)]
            lines.append("🔴 В эфире: " + (", ".join(_esc(st.display_name) for st in live) if live else "никого"))
            made = s.scalar(select(func.count(Clip.id)).where(Clip.created_at >= day)) or 0
            ready = s.scalar(select(func.count(Clip.id)).where(Clip.status == ClipStatus.RENDERED)) or 0
            pub = s.scalar(select(func.count(Publication.id)).where(Publication.status == PublicationStatus.PUBLISHED,
                                                                    Publication.finished_at >= day)) or 0
            queued = s.scalar(select(func.count(Publication.id)).where(
                Publication.status == PublicationStatus.SCHEDULED)) or 0
            lines += [f"✂️ Роликов за сутки: {made}", f"🎬 Готовы, ждут решения: {ready}",
                      f"📅 В очереди: {queued}", f"✅ Опубликовано за сутки: {pub}"]
            if self._muted:
                lines.append("🔕 Тихий режим")
            return "\n".join(lines)

    def _queue_text(self) -> str:
        with self.db.session() as s:
            rows = list(s.scalars(select(Publication).where(Publication.status == PublicationStatus.SCHEDULED)
                                  .order_by(Publication.scheduled_at).limit(10)))
            if not rows:
                return "Очередь пуста."
            out = ["<b>Очередь публикаций</b>"]
            for p in rows:
                out.append(f"{p.scheduled_at.astimezone().strftime('%d.%m %H:%M')} — {_esc(p.clip.title or '#' + str(p.clip_id))}")
            return "\n".join(out)
