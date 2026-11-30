"""Чтение чата Twitch анонимно (IRC, логин justinfan) и запись в JSONL с таймстампами.

Одно соединение на все каналы; автопереподключение с нарастающей паузой.
Строка файла: {"t": unix-время, "u": ник, "m": текст, "e": [эмоуты]}
"""

from __future__ import annotations

import asyncio
import json
import logging
import random
import time
from pathlib import Path
from typing import IO

log = logging.getLogger("clipfarm.chat")

HOST, PORT = "irc.chat.twitch.tv", 6667


def parse_privmsg(line: str) -> tuple[str, str, str, list[str]] | None:
    """(канал, ник, текст, эмоуты) из строки IRC с тегами или None."""
    tags: dict[str, str] = {}
    if line.startswith("@"):
        raw, _, line = line[1:].partition(" ")
        for kv in raw.split(";"):
            k, _, v = kv.partition("=")
            tags[k] = v
    parts = line.split(" ", 3)
    if len(parts) < 4 or parts[1] != "PRIVMSG":
        return None
    prefix, _, channel, trailing = parts
    text = trailing[1:] if trailing.startswith(":") else trailing
    if text.startswith("\x01ACTION ") and text.endswith("\x01"):
        text = text[8:-1]
    nick = tags.get("display-name") or prefix.lstrip(":").split("!", 1)[0]
    emotes: list[str] = []
    if tags.get("emotes"):
        for spec in tags["emotes"].split("/"):
            _, _, ranges = spec.partition(":")
            first = ranges.split(",")[0]
            a, _, b = first.partition("-")
            try:
                name = text[int(a):int(b) + 1]
            except ValueError:
                continue
            count = len(ranges.split(","))
            emotes += [name] * count
    return channel.lstrip("#").lower(), nick, text, emotes


class ChatHub:
    """Фоновое подключение к чату; каналы добавляются/убираются на лету."""

    def __init__(self, host: str = HOST, port: int = PORT) -> None:
        self.host, self.port = host, port
        self._files: dict[str, IO[str]] = {}
        self._counts: dict[str, int] = {}
        self._writer: asyncio.StreamWriter | None = None
        self._task: asyncio.Task | None = None
        self._stop = asyncio.Event()
        self.connected = False

    def count(self, login: str) -> int:
        return self._counts.get(login, 0)

    async def join(self, login: str, path: Path) -> None:
        login = login.lower()
        if login in self._files:
            self._files[login].close()
        path.parent.mkdir(parents=True, exist_ok=True)
        self._files[login] = path.open("a", encoding="utf-8", buffering=1)
        self._counts[login] = 0
        if self._writer:
            await self._send(f"JOIN #{login}")
        if not self._task:
            self._stop.clear()
            self._task = asyncio.create_task(self._run(), name="twitch-chat")

    async def part(self, login: str) -> None:
        login = login.lower()
        f = self._files.pop(login, None)
        if f:
            f.close()
        if self._writer:
            await self._send(f"PART #{login}")

    async def stop(self) -> None:
        self._stop.set()
        if self._writer:
            self._writer.close()
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except (asyncio.CancelledError, Exception):
                pass
            self._task = None
        for f in self._files.values():
            f.close()
        self._files.clear()

    async def _send(self, line: str) -> None:
        if self._writer:
            self._writer.write((line + "\r\n").encode())
            await self._writer.drain()

    async def _run(self) -> None:
        delay = 1.0
        while not self._stop.is_set():
            try:
                reader, self._writer = await asyncio.wait_for(asyncio.open_connection(self.host, self.port), 15)
                await self._send("CAP REQ :twitch.tv/tags twitch.tv/commands")
                await self._send("PASS SCHMOOPIIE")
                await self._send(f"NICK justinfan{random.randint(10000, 99999)}")
                for login in list(self._files):
                    await self._send(f"JOIN #{login}")
                self.connected = True
                delay = 1.0
                log.info("Чат Twitch подключён (%d каналов)", len(self._files))
                while not self._stop.is_set():
                    raw = await asyncio.wait_for(reader.readline(), 360)  # Twitch шлёт PING ~раз в 5 мин
                    if not raw:
                        raise ConnectionError("соединение закрыто")
                    line = raw.decode("utf-8", "replace").rstrip("\r\n")
                    if line.startswith("PING"):
                        await self._send("PONG" + line[4:])
                        continue
                    if " RECONNECT" in line[:80]:
                        raise ConnectionError("сервер попросил переподключиться")
                    msg = parse_privmsg(line)
                    if msg:
                        ch, nick, text, emotes = msg
                        f = self._files.get(ch)
                        if f:
                            f.write(json.dumps({"t": round(time.time(), 2), "u": nick, "m": text, "e": emotes},
                                               ensure_ascii=False) + "\n")
                            self._counts[ch] = self._counts.get(ch, 0) + 1
            except asyncio.CancelledError:
                raise
            except Exception as e:
                self.connected = False
                if self._stop.is_set():
                    break
                log.warning("Чат Twitch отключился: %s — повтор через %.0f с", e, delay)
                await asyncio.sleep(delay)
                delay = min(60.0, delay * 2)
            finally:
                if self._writer:
                    self._writer.close()
                    self._writer = None
