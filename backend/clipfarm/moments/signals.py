"""Извлечение сигналов из записи: громкость звука и активность чата по секундам."""

from __future__ import annotations

import json
import math
import re
import subprocess
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path

_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)

# Реакции чата. Ключи — в нижнем регистре.
LAUGH = {"kekw", "omegalul", "lul", "lulw", "icant", "xd", "xdd", "xddd", "lmao", "lol", "kek", "кек", "лол", "ору",
         "kekl", "pepelaugh", "😂", "🤣", "aware", "clueless", "ахахах", "хахаха"}
HYPE = {"pog", "pogchamp", "poggers", "pogu", "pagman", "ez", "clap", "ezclap", "gg", "🔥", "wow", "ого", "имба",
        "жесть", "легенда", "goat", "+", "++", "+++", "w", "letsgo", "сила", "мощь", "красава", "топ"}
SHOCK = {"monkas", "monkaw", "wtf", "omg", "d:", "nani", "😱", "😳", "?", "??", "???", "чтоо", "чтооо", "шок",
         "whaat", "what", "ебать", "нифига", "офигеть", "omegaroll"}
_LAUGH_RE = re.compile(r"^(?:[хx][аa]){2,}|^(?:[аa][хx]){2,}|^п[хx]а", re.IGNORECASE)


def classify(text: str, emotes: list[str]) -> str | None:
    tokens = [t.lower() for t in re.findall(r"[\w+?:]+|[😂🤣🔥😱😳]", text)] + [e.lower() for e in emotes]
    c = Counter()
    for t in tokens:
        if t in LAUGH or _LAUGH_RE.match(t):
            c["laugh"] += 1
        elif t in HYPE:
            c["hype"] += 1
        elif t in SHOCK:
            c["shock"] += 1
    return c.most_common(1)[0][0] if c else None


@dataclass
class ChatSeries:
    rate: list[float]  # сообщений в секунду (по секундам)
    react: dict[str, list[float]]  # реакции по категориям
    messages: list[tuple[float, str, str]] = field(default_factory=list)  # (сек от начала, ник, текст)
    total: int = 0


def chat_series(path: Path | None, t0: float, duration: float) -> ChatSeries:
    n = max(1, int(math.ceil(duration)))
    rate = [0.0] * n
    react = {k: [0.0] * n for k in ("laugh", "hype", "shock")}
    msgs: list[tuple[float, str, str]] = []
    if not path or not path.is_file():
        return ChatSeries(rate, react)
    with path.open(encoding="utf-8", errors="replace") as f:
        for line in f:
            try:
                d = json.loads(line)
            except ValueError:
                continue
            rel = float(d.get("t", 0)) - t0
            if rel < 0 or rel >= n:
                continue
            i = int(rel)
            rate[i] += 1
            cat = classify(d.get("m", ""), d.get("e") or [])
            if cat:
                react[cat][i] += 1
            msgs.append((rel, d.get("u", ""), d.get("m", "")))
    return ChatSeries(rate, react, msgs, len(msgs))


def audio_rms(ffmpeg: str, path: Path, step: float = 0.5, timeout: float = 1800) -> list[float]:
    """RMS-громкость (дБ) каждые step секунд. Тишина → −90."""
    sr = 16000
    n = int(sr * step)
    r = subprocess.run(
        [ffmpeg, "-hide_banner", "-loglevel", "error", "-i", str(path), "-vn", "-af",
         f"aresample={sr},aformat=channel_layouts=mono,asetnsamples=n={n}:p=0,astats=metadata=1:reset=1,"
         "ametadata=mode=print:key=lavfi.astats.Overall.RMS_level:file=-",
         "-f", "null", "-"],
        capture_output=True, text=True, timeout=timeout, creationflags=_NO_WINDOW,
    )
    out: list[float] = []
    for line in r.stdout.splitlines():
        if line.startswith("lavfi.astats.Overall.RMS_level="):
            v = line.split("=", 1)[1]
            try:
                f = float(v)
                out.append(f if math.isfinite(f) else -90.0)
            except ValueError:
                out.append(-90.0)
    return out


def per_second(values: list[float], step: float, n: int, how=max) -> list[float]:
    if not values:
        return [0.0] * n
    k = max(1, int(round(1 / step)))
    out = []
    for i in range(n):
        chunk = values[i * k:(i + 1) * k]
        out.append(how(chunk) if chunk else out[-1] if out else values[0])
    return out
