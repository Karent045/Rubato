"""Анализ записи стрима и нарезка моментов в ролики."""

from __future__ import annotations

import logging
import subprocess
import tempfile
from collections.abc import Callable
from datetime import datetime, timedelta
from pathlib import Path

import httpx
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..config import Paths
from ..db import utcnow
from ..llm import LLM, LLMError, titles_for_moments
from ..models import Clip, ClipStatus, Marker, Recording, RecordingStatus, Streamer
from ..moments.detect import (
    ClipMark,
    ForcedMark,
    Moment,
    chat_clip_marks,
    heuristic_title,
    pick_moments,
    score_series,
)
from ..moments.signals import audio_rms, chat_series, per_second
from ..moments.speech import Transcript, llm_pick, speech_series
from ..schemas import EditSettings
from ..secrets import SecretStore
from ..twitch.helix import HelixClient, TwitchError
from . import media, settings_store

log = logging.getLogger("clipfarm.moments")
_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)
STEP = 2  # секунд на точку графика таймлайна


class TwitchService:
    """Helix-клиент по ключам из Credential Manager (пересоздаётся при смене ключей)."""

    def __init__(self, secrets: SecretStore, http_factory: Callable[[], httpx.Client] | None = None) -> None:
        self.secrets = secrets
        self.http_factory = http_factory
        self._client: HelixClient | None = None
        self._keys: tuple[str, str] | None = None

    def helix(self) -> HelixClient | None:
        cid, sec = self.secrets.get("twitch_client_id"), self.secrets.get("twitch_client_secret")
        if not cid or not sec:
            return None
        if self._keys != (cid, sec):
            self._client = HelixClient(cid, sec, http=self.http_factory() if self.http_factory else None)
            self._keys = (cid, sec)
        return self._client


def make_llm(s: Session, secrets: SecretStore, http: httpx.Client | None = None) -> LLM | None:
    cfg = settings_store.load_settings(s)
    key = secrets.get("llm_api_key")
    if not key or not cfg.llm_model:
        return None
    return LLM(cfg.llm_provider, cfg.llm_model, key, cfg.llm_base_url, http=http)


def make_speech(s: Session, secrets: SecretStore, paths: Paths, rec: Recording):
    """Распознавание речи для заголовков — только облако (Groq): быстро и не грузит сервер."""
    cfg = settings_store.load_settings(s)
    key = secrets.get("groq_api_key")
    ff = media.find_tool("ffmpeg", paths)
    if not (cfg.titles_use_speech and key and ff and cfg.stt_engine != "local"):
        return None
    lang = EditSettings.model_validate(rec.streamer.edit_settings or {}).language

    def run(path: Path):
        from ..render.subtitles import transcribe_api

        return transcribe_api(path, api_key=key, ffmpeg=ff, model=cfg.stt_cloud_model, language=lang)

    return run


def make_scan(s: Session, secrets: SecretStore, paths: Paths, rec: Recording):
    """Полная расшифровка части записи (Groq Whisper Turbo: быстро, бесплатно до ~8 ч звука в сутки)."""
    cfg = settings_store.load_settings(s)
    key = secrets.get("groq_api_key")
    ff = media.find_tool("ffmpeg", paths)
    if not (cfg.speech_scan and key and ff and cfg.stt_engine != "local"):
        return None
    lang = EditSettings.model_validate(rec.streamer.edit_settings or {}).language

    def run(path: Path) -> Transcript:
        from ..render.subtitles import transcribe_api

        segs: list = []
        words = transcribe_api(path, api_key=key, ffmpeg=ff, model="whisper-large-v3-turbo", language=lang,
                               segments_out=segs)
        return Transcript(words=words, segments=segs)

    return run


def stream_segments(s: Session, rec: Recording) -> list[Recording]:
    if not rec.stream_id:
        return [rec]
    return list(s.scalars(select(Recording).where(Recording.streamer_id == rec.streamer_id,
                                                  Recording.stream_id == rec.stream_id).order_by(Recording.started_at)))


def stream_offset(s: Session, rec: Recording) -> float:
    segs = stream_segments(s, rec)
    first = segs[0].started_at if segs else rec.started_at
    return max(0.0, (rec.started_at - first).total_seconds())


def extract(ffmpeg: str, files: list[Path], start: float, duration: float, out: Path, work: Path) -> None:
    """Точный вырез [start, start+duration) из одной или нескольких подряд идущих частей записи."""
    out.parent.mkdir(parents=True, exist_ok=True)
    if len(files) == 1:
        inp = ["-ss", f"{start:.2f}", "-i", str(files[0])]
    else:
        lst = work / "concat.txt"
        lst.write_text("".join(f"file '{str(f).replace(chr(39), chr(39) * 2)}'\n" for f in files), encoding="utf-8")
        inp = ["-f", "concat", "-safe", "0", "-ss", f"{start:.2f}", "-i", str(lst)]
    r = subprocess.run(
        [ffmpeg, "-y", "-hide_banner", "-loglevel", "error", *inp, "-t", f"{duration:.2f}", "-map", "0:v:0", "-map", "0:a:0?",
         "-c:v", "libx264", "-preset", "ultrafast" if media.low_power() else "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k",
         "-movflags", "+faststart", str(out)],
        capture_output=True, text=True, timeout=600, creationflags=_NO_WINDOW,
    )
    if r.returncode != 0 or not out.is_file():
        raise RuntimeError(f"Не удалось вырезать момент: {r.stderr[-500:]}")


def _downsample(xs: list[float], how=max) -> list[float]:
    return [round(how(xs[i:i + STEP]), 2) for i in range(0, len(xs), STEP)]


def analyze_recording(
    s: Session, rec: Recording, paths: Paths, *, twitch: TwitchService | None, llm: LLM | None,
    create_clips: bool = True, speech=None, scan=None,
) -> list[Clip]:
    """speech(path) -> list[Word]: распознать речь ролика (для умных заголовков); None — без речи."""
    st: Streamer = rec.streamer
    es = EditSettings.model_validate(st.edit_settings or {})
    ff = media.find_tool("ffmpeg", paths)
    if not ff:
        raise RuntimeError("Не найден ffmpeg")
    src = Path(rec.file_path)
    if not src.is_file():
        raise RuntimeError("Файл записи не найден")
    p = media.probe(src, paths)
    dur = p.duration_s or rec.duration_s or 0
    if dur < 5:
        raise RuntimeError("Запись слишком короткая или повреждена")
    n = int(dur)
    t0 = rec.started_at.timestamp()

    chat = chat_series(Path(rec.chat_path) if rec.chat_path else None, t0, dur)
    audio = per_second(audio_rms(ff, src), 0.5, n, max)

    marks: list[ClipMark] = []
    helix = twitch.helix() if twitch else None
    if helix and st.twitch_user_id and rec.kind == "live":
        try:
            for c in helix.clips(st.twitch_user_id, rec.started_at - timedelta(minutes=1),
                                 rec.started_at + timedelta(seconds=dur + 600)):
                # клип создают уже после момента; его 30 с обычно заканчиваются в момент создания
                t = (c.created_at - rec.started_at).total_seconds() - min(c.duration, 30) / 2
                if 0 <= t < n:
                    marks.append(ClipMark(t=t, views=c.views, title=c.title, url=c.url))
        except TwitchError as e:
            log.warning("Клипы Twitch недоступны: %s", e, extra={"streamer_id": st.id})

    # Речь: полная расшифровка части → смех/реакции в словах + ИИ выбирает смешные моменты
    tr: Transcript | None = None
    if scan and create_clips:
        try:
            tr = scan(src)
            log.info("Речь распознана: %d слов", len(tr.words), extra={"streamer_id": st.id})
        except Exception as e:
            log.warning("Речь не распознана, ищу по чату и звуку: %s", e, extra={"streamer_id": st.id})
    score, parts = score_series(chat, audio, marks, n, speech_series(tr, n) if tr and tr.words else None)

    # «Клип сейчас!»: кнопка/Telegram + !clip в чате
    forced: list[ForcedMark] = []
    if create_clips:
        t_end = rec.started_at + timedelta(seconds=dur)
        for mk in s.scalars(select(Marker).where(Marker.streamer_id == st.id, Marker.clip_id.is_(None),
                                                 Marker.ts >= rec.started_at, Marker.ts < t_end)):
            forced.append(ForcedMark(t=(mk.ts - rec.started_at).total_seconds(), source=mk.source, ids=[mk.id]))
        forced += chat_clip_marks(chat, es.chat_clip_min)

    already = 0
    if rec.stream_id:
        already = s.scalar(select(func.count(Clip.id)).where(Clip.streamer_id == st.id, Clip.stream_id == rec.stream_id,
                                                             Clip.origin == "auto")) or 0
    per_part = max(1, round(es.clips_per_hour * dur / 3600 + 0.49))
    budget = max(0, min(per_part, es.max_clips_per_stream - already))
    if tr and tr.segments and llm and budget:
        peaks = sorted(range(n), key=lambda i: score[i], reverse=True)
        top: list[int] = []
        for i in peaks:
            if score[i] < 30 or len(top) >= 8:
                break
            if all(abs(i - j) > 20 for j in top):
                top.append(i)
        try:
            for pk in llm_pick(llm, tr, streamer=st.display_name, title=rec.stream_title or "", game=rec.game or "",
                               peaks=sorted(top), max_items=budget, min_len=es.clip_min_s, max_len=es.clip_max_s, n=n):
                if pk["score"] >= es.min_score:
                    forced.append(ForcedMark(t=(pk["start"] + pk["end"]) / 2, source="speech", start=pk["start"],
                                             end=pk["end"], score=pk["score"], category=pk["category"], title=pk["title"]))
        except Exception as e:
            log.warning("ИИ не разобрал расшифровку: %s", e, extra={"streamer_id": st.id})
        budget = max(0, budget - sum(1 for f in forced if f.source == "speech"))
    moments = pick_moments(score, parts, audio, chat, marks, min_score=es.min_score, max_count=budget,
                           min_len=es.clip_min_s, max_len=es.clip_max_s, forced=forced,
                           guarantee=es.guarantee_clip) if create_clips else []

    offset = stream_offset(s, rec)
    created: list[Clip] = []
    segs = stream_segments(s, rec)
    nxt = next((x for x in segs if x.started_at > rec.started_at and x.file_path and Path(x.file_path).is_file()), None)
    _, clips_dir = settings_store.effective_dirs(settings_store.load_settings(s), paths)
    made: list[tuple[Moment, Clip]] = []
    with tempfile.TemporaryDirectory(prefix="cf_cut_") as tmp:
        for i, m in enumerate(moments):
            files = [src]
            end = m.end
            if end >= n - 1 and nxt:  # момент на стыке частей — добираем из следующей
                files.append(Path(nxt.file_path))
                end = m.end + 8
            stamp = (rec.started_at + timedelta(seconds=m.start)).astimezone().strftime("%Y%m%d_%H%M%S")
            out = clips_dir / st.login / f"{st.login}_{stamp}_moment.mp4"
            try:
                extract(ff, files, m.start, end - m.start, out, Path(tmp))
            except RuntimeError as e:
                log.error("%s", e, extra={"streamer_id": st.id})
                continue
            clip = Clip(
                streamer_id=st.id, recording_id=rec.id, stream_id=rec.stream_id,
                source_start_s=round(offset + m.start, 1), source_end_s=round(offset + end, 1),
                score=m.score, signals={**m.signals, "category": m.category},
                title=heuristic_title(m, i + already, st.display_name, chat=chat),
                description="", hashtags=_default_tags(st, rec),
                source_path=str(out), file_path=str(out), origin="marker" if m.category == "marker" else "auto",
                duration_s=round(end - m.start, 1),
                status=ClipStatus.CANDIDATE if es.auto_render else ClipStatus.RENDERED,
                render_status="queued" if es.auto_render else "none",
            )
            thumb = out.with_suffix(".jpg")
            if media.make_thumbnail(out, thumb, paths, at_s=min(3.0, (end - m.start) / 2)):
                clip.thumbnail_path = str(thumb)
            s.add(clip)
            s.flush()
            created.append(clip)
            made.append((m, clip))
            for mid in m.signals.get("marker_ids", []):
                mk = s.get(Marker, mid)
                if mk:
                    mk.clip_id = clip.id
            # SQLite держит блокировку записи до commit: не держим её, пока ffmpeg режет следующий момент,
            # иначе запись стрима не может отметиться (heartbeat) и падает с «database is locked»
            s.commit()

    # Заголовки: LLM видит чат вокруг момента и (если есть ключ Groq) расшифровку речи стримера.
    if made and tr and tr.words:  # слова уже есть — субтитры и заголовки без повторного распознавания
        for _, clip in made:
            a = clip.source_start_s - offset
            ws = tr.words_between(a, a + (clip.duration_s or 0))
            clip.words = [{"start": round(w.start - a, 2), "end": round(w.end - a, 2), "text": w.text} for w in ws]
    if made and llm:
        s.commit()  # сетевые запросы (распознавание, LLM) — без открытой транзакции записи
        speech_text: dict[int, str] = {}
        for i, (_, clip) in enumerate(made):
            if clip.words:
                speech_text[i] = " ".join(w["text"] for w in clip.words)[:1200]
        if speech and not tr:
            for i, (_, clip) in enumerate(made):
                try:
                    ws = speech(Path(clip.source_path))
                    clip.words = [{"start": w.start, "end": w.end, "text": w.text} for w in ws]  # пригодится для субтитров
                    speech_text[i] = " ".join(w.text for w in ws)[:1200]
                except Exception as e:
                    log.warning("Речь для заголовка не распознана: %s", e, extra={"streamer_id": st.id})
        titles = _titles([m for m, _ in made], chat, llm, st, rec, es, speech_text)
        for i, (m, clip) in enumerate(made):
            t = titles.get(i)
            if m.signals.get("title"):  # ИИ уже придумал заголовок, когда выбирал момент по речи
                t = {**(t or {}), "title": m.signals["title"]}
            if t:
                clip.title = t["title"]
                clip.description = t.get("description", "")
                clip.hashtags = t.get("hashtags") or clip.hashtags

    rec.analysis = {
        "step": STEP, "duration": dur, "offset": offset,
        "chat": _downsample(chat.rate, sum), "audio": _downsample(audio, max), "score": _downsample(score, max),
        "messages": chat.total,
        "clips": [{"t": round(c.t, 1), "views": c.views, "title": c.title, "url": c.url} for c in marks],
        "moments": [{"start": m.start, "end": m.end, "score": m.score, "category": m.category} for m in moments],
    }
    rec.analyzed_at = utcnow()
    rec.status = RecordingStatus.PROCESSED
    keep_h = settings_store.load_settings(s).recordings_keep_h
    if keep_h and create_clips:  # «оставлять только ролики»: запись больше не нужна после нарезки
        when = utcnow() + timedelta(hours=keep_h)
        if rec.delete_after is None or rec.delete_after > when:
            rec.delete_after = when
    rec.error = None
    if created:
        log.info("Найдено моментов: %d (%s, часть %s)", len(created), st.display_name,
                 rec.started_at.astimezone().strftime("%H:%M"), extra={"streamer_id": st.id, "event": "moments_found"})
    return created


def _default_tags(st: Streamer, rec: Recording) -> list[str]:
    tags = [st.login, "twitch", "стрим", "shorts"]
    if rec.game:
        tags.insert(1, "".join(ch for ch in rec.game if ch.isalnum())[:30])
    return [t for t in tags if t]


def _titles(moments: list[Moment], chat, llm: LLM | None, st: Streamer, rec: Recording, es: EditSettings,
            speech: dict[int, str] | None = None) -> dict[int, dict]:
    if not moments or not llm:
        return {}
    items = []
    for i, m in enumerate(moments):
        # реакция чата отстаёт от события на несколько секунд
        lines = [t for (t_rel, u, t) in chat.messages if m.start <= t_rel <= m.end + 12]
        items.append({"id": i, "chat": lines[:50], "category": m.category,
                      "speech": (speech or {}).get(i)})
    try:
        res = titles_for_moments(llm, items, streamer=st.display_name, stream_title=rec.stream_title or "",
                                 game=rec.game or "", language=es.language)
        return {int(r["id"]): r for r in res if str(r["id"]).isdigit() or isinstance(r["id"], int)}
    except (LLMError, ValueError) as e:
        log.warning("LLM не придумала заголовки: %s — использую шаблоны", e, extra={"streamer_id": st.id})
        return {}


def manual_clip(s: Session, rec: Recording, paths: Paths, start: float, end: float, title: str) -> Clip:
    """Ролик из выделенного вручную отрезка записи (секунды от начала этой части)."""
    ff = media.find_tool("ffmpeg", paths)
    if not ff:
        raise RuntimeError("Не найден ffmpeg")
    st = rec.streamer
    es = EditSettings.model_validate(st.edit_settings or {})
    _, clips_dir = settings_store.effective_dirs(settings_store.load_settings(s), paths)
    stamp = (rec.started_at + timedelta(seconds=start)).astimezone().strftime("%Y%m%d_%H%M%S")
    out = clips_dir / st.login / f"{st.login}_{stamp}_manual.mp4"
    with tempfile.TemporaryDirectory(prefix="cf_cut_") as tmp:
        extract(ff, [Path(rec.file_path)], start, end - start, out, Path(tmp))
    offset = stream_offset(s, rec)
    clip = Clip(
        streamer_id=st.id, recording_id=rec.id, stream_id=rec.stream_id, source_start_s=offset + start,
        source_end_s=offset + end, score=0, signals={"manual": True}, title=title.strip()[:200] or f"{st.display_name}: момент",
        hashtags=_default_tags(st, rec), source_path=str(out), file_path=str(out), origin="manual",
        duration_s=round(end - start, 1), status=ClipStatus.CANDIDATE if es.auto_render else ClipStatus.RENDERED,
        render_status="queued" if es.auto_render else "none",
    )
    thumb = out.with_suffix(".jpg")
    if media.make_thumbnail(out, thumb, paths, at_s=min(2.0, (end - start) / 2)):
        clip.thumbnail_path = str(thumb)
    s.add(clip)
    s.flush()
    return clip


def recording_started_from_name(name: str) -> datetime | None:
    """login_YYYYMMDD_HHMMSS.ts → локальное время начала куска."""
    import re

    m = re.search(r"_(\d{8})_(\d{6})", name)
    if not m:
        return None
    return datetime.strptime(m.group(1) + m.group(2), "%Y%m%d%H%M%S").astimezone()
