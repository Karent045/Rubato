"""Поиск лучших моментов: сумма сигналов → оценка 0–100 → непересекающиеся окна 15–60 с.

Сигналы:
- всплеск сообщений в чате относительно «фона» последних минут (чат реагирует с задержкой ~6 с);
- доля реакций (смех/хайп/шок, эмоуты KEKW, Pog и т.п.);
- пики громкости (крик, смех) относительно обычного уровня стрима;
- клипы, которые сделали зрители, — самый сильный сигнал.
"""

from __future__ import annotations

import math
import re
import statistics
from collections import Counter
from dataclasses import dataclass, field

from .signals import ChatSeries

CHAT_LAG = 6  # секунд: чат пишет после момента


_CLIP_CMD = re.compile(r"^\s*!(clip|клип|кл)\b", re.IGNORECASE)


@dataclass
class ClipMark:
    t: float  # секунда записи
    views: int
    title: str = ""
    url: str = ""


@dataclass
class Moment:
    start: float
    end: float
    peak: float
    score: float
    signals: dict = field(default_factory=dict)
    category: str | None = None
    clip_title: str | None = None


def _rolling(values: list[float], radius: int, fn) -> list[float]:
    """Скользящая статистика по грубой сетке (быстро на часовых записях)."""
    n = len(values)
    if n == 0:
        return []
    stride = max(1, radius // 6)
    grid = {}
    for c in range(0, n, stride):
        a, b = max(0, c - radius), min(n, c + radius + 1)
        grid[c] = fn(values[a:b])
    return [grid[(i // stride) * stride] for i in range(n)]


def _mad(xs: list[float]) -> float:
    m = statistics.median(xs)
    return statistics.median([abs(x - m) for x in xs]) if xs else 0.0


def _smooth(xs: list[float], r: int) -> list[float]:
    n = len(xs)
    pref = [0.0]
    for x in xs:
        pref.append(pref[-1] + x)
    return [(pref[min(n, i + r + 1)] - pref[max(0, i - r)]) / (min(n, i + r + 1) - max(0, i - r)) for i in range(n)]


def clamp01(x: float) -> float:
    return 0.0 if x < 0 else 1.0 if x > 1 else x


def score_series(chat: ChatSeries, audio_db: list[float], clips: list[ClipMark], n: int,
                 speech: dict[str, list[float]] | None = None) -> tuple[list[float], dict]:
    # --- чат: сообщений за 5 с, сдвинуто на задержку реакции ---
    rate5 = _smooth(chat.rate[:n] + [0.0] * max(0, n - len(chat.rate)), 2)
    rate5 = [x * 5 for x in rate5]
    med = _rolling(rate5, 120, statistics.median)
    mad = _rolling(rate5, 120, _mad)
    chat_z = [(rate5[i] - med[i]) / (mad[i] * 1.4826 + 1.0) for i in range(n)]
    reacts = [sum(chat.react[k][i] if i < len(chat.react[k]) else 0 for k in chat.react) for i in range(n)]
    react5 = [x * 5 for x in _smooth(reacts, 2)]
    react_ratio = [react5[i] / (rate5[i] + 2.0) for i in range(n)]
    shift = lambda xs: xs[CHAT_LAG:] + [xs[-1]] * CHAT_LAG if len(xs) > CHAT_LAG else xs  # noqa: E731
    chat_z, react_ratio = shift(chat_z), shift(react_ratio)

    # --- звук: громкость выше обычной для этого стрима ---
    a = audio_db[:n] + [audio_db[-1] if audio_db else -90.0] * max(0, n - len(audio_db))
    a_med = _rolling(a, 60, statistics.median)
    a_mad = _rolling(a, 60, _mad)
    audio_z = [(a[i] - a_med[i]) / (a_mad[i] * 1.4826 + 1.5) for i in range(n)]

    # --- клипы зрителей ---
    bump = [0.0] * n
    for c in clips:
        w = 1.0 + math.log1p(max(0, c.views)) / 3
        for i in range(max(0, int(c.t) - 30), min(n, int(c.t) + 30)):
            bump[i] += w * math.exp(-((i - c.t) ** 2) / (2 * 9.0 ** 2))

    has_chat = chat.total >= 30
    raw = []
    for i in range(n):
        s = 0.22 * clamp01(audio_z[i] / 3.0) + 0.55 * clamp01(bump[i])
        if has_chat:
            s += 0.5 * clamp01(chat_z[i] / 4.0) + 0.3 * clamp01(react_ratio[i] / 0.6)
        else:  # без чата больше доверяем звуку
            s += 0.45 * clamp01(audio_z[i] / 3.0)
        if speech:  # смех и бурные реакции в речи стримера
            s += 0.6 * clamp01(speech["laugh"][i] / 1.5) + 0.3 * clamp01(speech["wow"][i] / 2.0)
        raw.append(s)
    # насыщающая шкала: сильные моменты различимы между собой, а не все «100»
    score = [round(100 * (1 - math.exp(-1.5 * x)), 1) for x in _smooth(raw, 2)]
    parts = {"chat_z": chat_z, "audio_z": audio_z, "react": react_ratio, "bump": bump, "has_chat": has_chat}
    if speech:
        parts["laugh"], parts["wow"] = speech["laugh"], speech["wow"]
    return score, parts


@dataclass
class ForcedMark:
    """Момент, который точно нужен: «Клип сейчас!» или !clip от зрителей. t — когда нажали (сек записи)."""

    t: float
    source: str
    count: int = 1
    ids: list[int] = field(default_factory=list)
    # ИИ по расшифровке речи сразу знает границы, оценку и заголовок
    start: float | None = None
    end: float | None = None
    score: float | None = None
    category: str | None = None
    title: str | None = None


def chat_clip_marks(chat: ChatSeries, min_count: int, window: float = 30) -> list[ForcedMark]:
    """Зрители пишут !clip / !клип — группируем команды в окне 30 с, разные ники."""
    if min_count <= 0:
        return []
    hits = sorted((t, u.lower()) for t, u, m in chat.messages if _CLIP_CMD.match(m or ""))
    out: list[ForcedMark] = []
    i = 0
    while i < len(hits):
        j, users = i, set()
        while j < len(hits) and hits[j][0] - hits[i][0] <= window:
            users.add(hits[j][1])
            j += 1
        if len(users) >= min_count:
            out.append(ForcedMark(t=hits[i][0], source="chat", count=len(users)))
            i = j
        else:
            i += 1
    return out


def pick_moments(score: list[float], parts: dict, audio_db: list[float], chat: ChatSeries, clips: list[ClipMark], *,
                 min_score: float, max_count: int, min_len: int, max_len: int,
                 forced: list[ForcedMark] | None = None, guarantee: bool = False) -> list[Moment]:
    n = len(score)
    taken: list[tuple[float, float]] = []
    out: list[Moment] = []
    a0 = audio_db + [-90.0] * max(0, n - len(audio_db))
    # Отметки зрителей/стримера: момент обычно случился ДО нажатия — берём ~25 с до и ~8 с после.
    for fm in sorted(forced or [], key=lambda f: f.t):
        if any(s - 3 <= fm.t <= e + 3 for s, e in taken):
            ex = next(m for m in out if m.start - 3 <= fm.t <= m.end + 3)
            ex.signals["markers"] = ex.signals.get("markers", 1) + 1
            ex.signals.setdefault("marker_ids", []).extend(fm.ids)
            continue
        if fm.start is not None and fm.end is not None:  # границы от ИИ: подравниваем под нужную длину
            start, end = max(0.0, fm.start), min(float(n), fm.end)
            if end - start > max_len:
                mid = (start + end) / 2
                start, end = max(0.0, mid - max_len / 2), min(float(n), mid + max_len / 2)
            if end - start < min_len:
                pad = (min_len - (end - start)) / 2
                start, end = max(0.0, start - pad), min(float(n), end + pad)
        else:
            want = max(min_len, min(max_len, 33))
            end = min(float(n), fm.t + 8)
            start = max(0.0, end - want)
            start = _snap_quiet(a0, start, 2)
            if end - start < min(min_len, n):
                end = min(float(n), start + min_len)
        if any(not (end <= s or start >= e) for s, e in taken):
            continue
        taken.append((start, end))
        seg = score[int(start):int(end) + 1] or [0]
        if fm.start is not None:
            out.append(Moment(start=round(start, 1), end=round(end, 1), peak=fm.t, score=round(fm.score or max(seg), 1),
                              category=fm.category or "story", clip_title=None,
                              signals={"speech_pick": True, "title": fm.title or "", "marker_ids": fm.ids}))
            continue
        out.append(Moment(start=round(start, 1), end=round(end, 1), peak=fm.t, score=round(max(max(seg), 70), 1),
                          category="marker", signals={"marker": fm.source, "markers": fm.count, "marker_ids": fm.ids}))
    nforced = len(out)  # отметки не съедают лимит роликов за стрим
    order = sorted(range(n), key=lambda i: score[i], reverse=True)
    a = audio_db + [-90.0] * max(0, n - len(audio_db))
    def scan(thr: float, limit: int) -> None:
        for p in order:
            if score[p] < thr or len(out) - nforced >= limit:
                break
            if any(s - 5 <= p <= e + 5 for s, e in taken):
                continue
            half = score[p] * 0.5
            lo = p
            while lo > 0 and score[lo - 1] >= half and p - lo < max_len:
                lo -= 1
            hi = p
            while hi < n - 1 and score[hi + 1] >= half and hi - p < max_len:
                hi += 1
            start, end = lo - 10, hi + 4  # завязка до пика и реакция после
            if end - start < min_len:
                pad = (min_len - (end - start)) / 2
                start, end = start - pad, end + pad
            if end - start > max_len:
                start, end = p - max_len * 0.65, p + max_len * 0.35
            start, end = max(0.0, start), min(float(n), end)
            if end - start < min(min_len, n):
                continue
            start = _snap_quiet(a, start, 2)  # режем на «вдохе», а не посреди слова
            end = _snap_quiet(a, end, 2)
            if end - start < min_len:  # подгонка к паузам не должна делать ролик короче минимума
                end = min(float(n), start + min_len)
                start = max(0.0, end - min_len)
            if any(not (end <= s or start >= e) for s, e in taken):
                continue
            taken.append((start, end))

            cats = Counter()
            for k in ("laugh", "hype", "shock"):
                cats[k] = sum(chat.react[k][int(start):int(end) + CHAT_LAG + 1]) if chat.react[k] else 0
            cat = cats.most_common(1)[0][0] if cats and cats.most_common(1)[0][1] > 0 else None
            if parts.get("laugh") and max(parts["laugh"][int(start):int(end) + 1] or [0]) >= 0.8:
                cat = "laugh"  # стример смеялся
            near = [c for c in clips if start - 5 <= c.t <= end + 15]
            best_clip = max(near, key=lambda c: c.views) if near else None
            out.append(Moment(
                start=round(start, 1), end=round(end, 1), peak=float(p), score=round(score[p], 1), category=cat,
                clip_title=best_clip.title if best_clip else None,
                signals={
                    "chat_z": round(max(parts["chat_z"][int(start):int(end) + 1] or [0]), 2),
                    "audio_z": round(max(parts["audio_z"][int(start):int(end) + 1] or [0]), 2),
                    "reactions": dict(cats),
                    "viewer_clips": len(near),
                    "clip_views": sum(c.views for c in near),
                },
            ))

    scan(min_score, max_count)
    # Тихий кусок без явных пиков: всё равно берём лучший момент, если он хоть чем-то выделяется
    if guarantee and len(out) == nforced and max_count > 0 and n >= min_len:
        scan(max(28.0, min_score * 0.55), 1)
    return sorted(out, key=lambda m: m.start)


def _snap_quiet(audio: list[float], t: float, radius: int) -> float:
    i = int(t)
    lo, hi = max(0, i - radius), min(len(audio) - 1, i + radius)
    if lo >= hi:
        return t
    j = min(range(lo, hi + 1), key=lambda k: audio[k])
    return float(j)


HEURISTIC_TITLES = {
    "laugh": ["Чат умер со смеху 😂", "Я не могу 😂", "Это надо видеть 😂", "Самый смешной момент стрима"],
    "hype": ["Невероятный момент 🔥", "Это было мощно 🔥", "Чат в восторге", "Легендарный момент"],
    "shock": ["Чат в шоке 😱", "Что это было?!", "Никто не ожидал", "Такого никто не ждал 😳"],
    None: ["Лучший момент стрима", "Смотри до конца", "Это нужно увидеть", "Момент дня"],
}


_EMOTE = re.compile(r"^[A-Za-z0-9_]+$")  # KEKW, LUL, Pog — смайлы Twitch, в заголовок не годятся


def chat_phrase(chat: ChatSeries, start: float, end: float, min_users: int = 4) -> str | None:
    """Фраза, которую чат дружно повторял в момент (≥ min_users разных зрителей)."""
    users: dict[str, set[str]] = {}
    shown: dict[str, str] = {}
    for t, u, msg in chat.messages:
        if not (start <= t <= end + 12) or not msg:
            continue
        txt = " ".join(msg.split())
        key = txt.lower().strip("!?.)( ")
        if not (4 <= len(key) <= 40) or _EMOTE.match(key.replace(" ", "")) or key.startswith(("!", "@", "http")):
            continue
        users.setdefault(key, set()).add(u.lower())
        shown.setdefault(key, txt)
    best = max(users, key=lambda k: len(users[k]), default=None)
    if best and len(users[best]) >= min_users:
        return shown[best][:40]
    return None


def heuristic_title(m: Moment, i: int, streamer: str, chat: ChatSeries | None = None) -> str:
    if m.clip_title and len(m.clip_title.strip()) >= 4:
        return m.clip_title.strip()[:90]  # зрители уже придумали название
    phrase = chat_phrase(chat, m.start, m.end) if chat else None
    if phrase:
        return f"{streamer}: чат пишет «{phrase}»"
    if m.category == "marker" and m.signals.get("marker") == "chat":
        return f"{streamer}: чат кричал «клипай!»"
    variants = HEURISTIC_TITLES.get(m.category, HEURISTIC_TITLES[None])
    return f"{streamer}: {variants[i % len(variants)]}"
