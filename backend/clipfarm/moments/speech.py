"""Поиск моментов по речи: полная расшифровка части записи (Groq Whisper) →
смех и восклицания по словам + ИИ читает расшифровку и выбирает смешное/интересное."""

from __future__ import annotations

import logging
import math
import re
from dataclasses import dataclass, field

log = logging.getLogger("clipfarm.moments")

# Смех в расшифровке Whisper: «ха-ха», «ахахах», «хи-хи», пометки «(смех)», «[laughter]»
_LAUGH = re.compile(r"(?:\b|^)(?:[хx][аa]){2,}|а?[хx][аa][хx][аa]\w*|(?:[хx]и){2,}|\(?\[?\b(?:смех|смеётся|смеется|laugh\w*|хохот)\b\]?\)?|\bору\b|\bлол\b|\blol\b|кек",
                    re.IGNORECASE)
# Яркие реакции: удивление, мат, крик
_WOW = re.compile(r"\b(?:бля\w*|пизд\w*|ху[её]\w*|ахуе\w*|охуе\w*|еба\w*|ёба\w*|сука|нихуя|нифига|ничего себе|"
                  r"да ладно|что{1,}|чё|шо|вау|wow|оо+|аа+|не может быть|господи|капец|жесть|офигеть|обалдеть|"
                  r"какого|нет+|стоп|подожди|смотри+)\b", re.IGNORECASE)


@dataclass
class Transcript:
    words: list = field(default_factory=list)  # [Word(start, end, text)]
    segments: list[tuple[float, float, str]] = field(default_factory=list)

    def words_between(self, a: float, b: float) -> list:
        return [w for w in self.words if a <= w.start < b]


def speech_series(tr: Transcript, n: int) -> dict[str, list[float]]:
    """Посекундно: сколько смеха и ярких реакций в речи (сглажено ±2 с)."""
    laugh = [0.0] * n
    wow = [0.0] * n
    for w in tr.words:
        i = int(w.start)
        if not 0 <= i < n:
            continue
        if _LAUGH.search(w.text):
            laugh[i] += 1
        elif _WOW.search(w.text):
            wow[i] += 1
    for sg_start, sg_end, text in tr.segments:  # пометки смеха бывают только на уровне фраз
        if re.search(r"[\(\[]\s*(?:смех|laugh)", text, re.IGNORECASE):
            for i in range(max(0, int(sg_start)), min(n, int(sg_end) + 1)):
                laugh[i] += 0.5
    return {"laugh": _spread(laugh, 2), "wow": _spread(wow, 2)}


def _spread(xs: list[float], r: int) -> list[float]:
    out = [0.0] * len(xs)
    for i, v in enumerate(xs):
        if v:
            for j in range(max(0, i - r), min(len(xs), i + r + 1)):
                out[j] = max(out[j], v * math.exp(-((i - j) ** 2) / 4))
    return out


PICK_SYSTEM = """Ты — редактор нарезок со стримов Twitch для TikTok/Shorts. Тебе дают расшифровку речи стримера
за кусок эфира (секунды от начала куска) и где был всплеск чата/громкости.
Найди самые смешные и интересные моменты, которые зайдут как отдельный короткий ролик:
шутки и смешные фразы, смех, эпичные/обидные игровые ситуации, бурные реакции, неожиданные признания, конфликты.
Не бери скучные куски (тишина, монотонные объяснения, реклама, чтение доната без реакции).
Каждый момент — цельная мини-история: начни за 3–8 с до завязки, закончи после панчлайна/реакции.
Ответ строго JSON: {"moments": [{"start": сек, "end": сек, "score": 0-100, "category": "laugh|hype|shock|story",
"title": "заголовок до 60 символов, по делу, не капсом, без «шок»", "why": "коротко почему"}]}.
score ≥ 80 — точно смешно/круто, 60–79 — хорошо, ниже 60 не возвращай. Если ничего стоящего — пустой список."""


def llm_pick(llm, tr: Transcript, *, streamer: str, title: str, game: str, peaks: list[float],
             max_items: int, min_len: int, max_len: int, n: int) -> list[dict]:
    if not tr.segments or max_items <= 0:
        return []
    lines = [f"[{int(a)}-{int(b)}] {t}" for a, b, t in tr.segments]
    text = "\n".join(lines)
    if len(text) > 10000:  # бесплатный тариф Groq: ~8K токенов в минуту на запрос+ответ
        text = text[:10000]
    user = (f"Стример: {streamer}\nСтрим: {title}\nИгра: {game}\n"
            f"Всплески чата/звука (сек): {', '.join(str(int(p)) for p in peaks[:12]) or 'нет'}\n"
            f"Длина ролика: от {min_len} до {max_len} с. Максимум моментов: {max_items}.\n\nРасшифровка:\n{text}")
    data = llm.complete_json(PICK_SYSTEM, user, max_tokens=1500)
    out = []
    for m in (data or {}).get("moments", [])[:max_items]:
        try:
            a, b, sc = float(m["start"]), float(m["end"]), float(m.get("score", 0))
        except (KeyError, TypeError, ValueError):
            continue
        if sc < 60 or not (0 <= a < n) or b <= a:
            continue
        out.append({"start": a, "end": min(b, n), "score": min(sc, 100.0),
                    "category": m.get("category") if m.get("category") in ("laugh", "hype", "shock", "story") else "story",
                    "title": str(m.get("title") or "").strip()[:90], "why": str(m.get("why") or "")[:200]})
    return out
