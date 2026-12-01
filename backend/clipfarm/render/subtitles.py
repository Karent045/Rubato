"""Субтитры по словам: распознавание (faster-whisper, если установлен) и генерация ASS
с подсветкой текущего слова и «прыжком» (pop) — как в популярных Shorts."""

from __future__ import annotations

import logging
from dataclasses import dataclass
from pathlib import Path

from .styles import SubsStyle
from .text import hex_rgb

log = logging.getLogger("clipfarm.render")


@dataclass
class Word:
    start: float
    end: float
    text: str


def whisper_available() -> bool:
    try:
        import faster_whisper  # noqa: F401
        return True
    except ImportError:
        return False


_model_cache: dict[tuple[str, str], object] = {}


def transcribe(audio_path: Path, *, model: str = "small", device: str = "auto", language: str | None = "ru",
               models_dir: Path | None = None) -> list[Word]:
    """Распознавание речи с таймингами слов. Модель скачивается при первом запуске (кешируется)."""
    from faster_whisper import WhisperModel

    if device == "auto":
        try:
            import ctranslate2

            device = "cuda" if ctranslate2.get_cuda_device_count() > 0 else "cpu"
        except Exception:
            device = "cpu"
    key = (model, device)
    if key not in _model_cache:
        _model_cache[key] = WhisperModel(model, device=device, compute_type="float16" if device == "cuda" else "int8",
                                         download_root=str(models_dir) if models_dir else None)
    m = _model_cache[key]
    segments, _ = m.transcribe(str(audio_path), language=language, word_timestamps=True, vad_filter=True)  # type: ignore[attr-defined]
    words: list[Word] = []
    for seg in segments:
        for w in seg.words or []:
            t = w.word.strip()
            if t:
                words.append(Word(float(w.start), float(w.end), t))
    return words


GROQ_URL = "https://api.groq.com/openai/v1/audio/transcriptions"


def transcribe_api(audio_path: Path, *, api_key: str, ffmpeg: str, model: str = "whisper-large-v3",
                   language: str | None = "ru", url: str = GROQ_URL, http=None, segments_out: list | None = None) -> list[Word]:
    """Whisper Large v3 в облаке (Groq, OpenAI-совместимый API) — лучшая точность без нагрузки на сервер.

    Звук сжимается в моно 16 кГц Opus (~0.25 МБ/мин), чтобы уложиться в лимит размера файла."""
    import subprocess
    import tempfile

    import httpx

    with tempfile.TemporaryDirectory(prefix="cf_stt_") as tmp:
        a = Path(tmp) / "a.ogg"
        r = subprocess.run([ffmpeg, "-loglevel", "error", "-y", "-i", str(audio_path), "-vn", "-ac", "1", "-ar", "16000",
                            "-c:a", "libopus", "-b:a", "24k", str(a)], capture_output=True, timeout=300,
                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        if r.returncode != 0 or not a.is_file():
            raise RuntimeError("не удалось извлечь звук: " + r.stderr.decode(errors="replace")[-200:])
        data = {"model": model, "response_format": "verbose_json",
                "timestamp_granularities[]": ["word", "segment"] if segments_out is not None else "word",
                "temperature": "0"}
        if language:
            data["language"] = language
        client = http or httpx.Client(timeout=httpx.Timeout(20, read=180))
        try:
            with a.open("rb") as fh:
                resp = client.post(url, headers={"Authorization": f"Bearer {api_key}"}, data=data,
                                   files={"file": ("audio.ogg", fh, "audio/ogg")})
        finally:
            if http is None:
                client.close()
    if resp.status_code == 401:
        raise RuntimeError("ключ Groq неверный (Настройки → Распознавание речи)")
    if resp.status_code == 429:
        raise RuntimeError("исчерпан бесплатный лимит Groq — попробуйте позже")
    if resp.status_code >= 400:
        raise RuntimeError(f"сервис распознавания: HTTP {resp.status_code} {resp.text[:200]}")
    body = resp.json()
    if segments_out is not None:
        for sg in body.get("segments") or []:
            t = str(sg.get("text", "")).strip()
            if t:
                segments_out.append((float(sg["start"]), float(sg["end"]), t))
    out: list[Word] = []
    for w in body.get("words") or []:
        t = str(w.get("word", "")).strip()
        if t:
            out.append(Word(float(w["start"]), float(w["end"]), t))
    return out


def _ass_color(hex_color: str, alpha: int = 0) -> str:
    r, g, b = hex_rgb(hex_color)
    return f"&H{alpha:02X}{b:02X}{g:02X}{r:02X}"


def _ts(t: float) -> str:
    t = max(0.0, t)
    h = int(t // 3600)
    m = int(t % 3600 // 60)
    s = t % 60
    return f"{h}:{m:02d}:{s:05.2f}"


def _esc(text: str) -> str:
    return text.replace("\\", "\\\\").replace("{", "(").replace("}", ")").replace("\n", " ")


def group_words(words: list[Word], per_line: int, max_gap: float = 0.7) -> list[list[Word]]:
    """Группы по N слов; новая группа также после паузы или конца фразы."""
    groups: list[list[Word]] = []
    cur: list[Word] = []
    for w in words:
        if cur and (len(cur) >= per_line or w.start - cur[-1].end > max_gap or cur[-1].text[-1:] in ".!?…"):
            groups.append(cur)
            cur = []
        cur.append(w)
    if cur:
        groups.append(cur)
    return groups


def build_ass(words: list[Word], style: SubsStyle, family: str, *, width: int = 1080, height: int = 1920,
              margin_v: int | None = None, avoid: tuple[float, float, int, int] | None = None) -> str:
    """avoid = (start, end, y_top, y_bottom): пока на экране баннер, субтитры обходят его по высоте."""
    """ASS-файл: одна строка на каждое слово группы, текущее слово подсвечено и «подпрыгивает»."""
    if margin_v is None:
        margin_v = {"low": int(height * 0.24), "middle": int(height * 0.42), "high": int(height * 0.62)}[style.position]
    head = (
        "[Script Info]\nScriptType: v4.00+\nWrapStyle: 2\nScaledBorderAndShadow: yes\n"
        f"PlayResX: {width}\nPlayResY: {height}\n\n"
        "[V4+ Styles]\n"
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, "
        "Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, "
        "MarginR, MarginV, Encoding\n"
        f"Style: Sub,{family},{style.size},{_ass_color(style.color)},{_ass_color(style.highlight)},"
        f"{_ass_color(style.stroke_color)},{_ass_color('#000000', 0x60)},0,0,0,0,100,100,1,0,1,"
        f"{style.stroke},{style.shadow},2,60,60,{margin_v},1\n\n"
        "[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"
    )
    hl = _ass_color(style.highlight)
    base = _ass_color(style.color)
    lines: list[str] = []
    base_y = height - margin_v  # линия низа субтитров при выравнивании по низу
    line_h = int(style.size * 1.25)
    for group in group_words(words, style.words_per_line):
        texts = [_esc(w.text.upper() if style.uppercase else w.text) for w in group]
        for i, w in enumerate(group):
            start = w.start
            end = group[i + 1].start if i + 1 < len(group) else max(w.end, w.start + 0.25)
            parts = []
            for j, t in enumerate(texts):
                if j == i:
                    pop = r"\t(0,90,\fscx112\fscy112)\t(90,180,\fscx100\fscy100)" if style.animation == "pop" else ""
                    parts.append(f"{{\\c{hl}{pop}}}{t}{{\\c{base}\\fscx100\\fscy100}}")
                else:
                    parts.append(t)
            pos = ""
            if avoid and start < avoid[1] and end > avoid[0]:
                top, bottom = avoid[2], avoid[3]
                if base_y - line_h < bottom and base_y > top:  # иначе и так не пересекаются
                    if bottom + 30 + line_h <= height - 110:
                        pos = f"{{\\an8\\pos({width // 2},{bottom + 30})}}"
                    else:
                        pos = f"{{\\an2\\pos({width // 2},{max(line_h, top - 30)})}}"
            lines.append(f"Dialogue: 0,{_ts(start)},{_ts(end)},Sub,,0,0,0,,{pos}{' '.join(parts)}")
    return head + "\n".join(lines) + "\n"
