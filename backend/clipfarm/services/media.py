"""Работа с видеофайлами: ffprobe, превью, импорт готовых роликов."""

from __future__ import annotations

import json
import logging
import re
import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path

from ..config import Paths

log = logging.getLogger("clipfarm.media")

VIDEO_EXTS = {".mp4", ".mov", ".webm"}
_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def find_tool(name: str, paths: Paths) -> str | None:
    """Сначала встроенные инструменты приложения (tools/), затем PATH."""
    for cand in (paths.tools / f"{name}.exe", paths.tools / name, paths.tools / "bin" / f"{name}.exe"):
        if cand.is_file():
            return str(cand)
    return shutil.which(name)


@dataclass
class ProbeResult:
    duration_s: float | None = None
    width: int | None = None
    height: int | None = None
    fps: float | None = None
    vcodec: str | None = None
    has_audio: bool = False


def probe(path: Path, paths: Paths) -> ProbeResult:
    exe = find_tool("ffprobe", paths)
    if not exe:
        return ProbeResult()
    try:
        r = subprocess.run(
            [exe, "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(path)],
            capture_output=True, text=True, timeout=30, creationflags=_NO_WINDOW,
        )
        data = json.loads(r.stdout or "{}")
    except (OSError, subprocess.SubprocessError, ValueError) as e:
        log.warning("ffprobe не смог прочитать %s: %s", path.name, e)
        return ProbeResult()
    v = next((st for st in data.get("streams", []) if st.get("codec_type") == "video"), {})
    fps = None
    if rate := v.get("avg_frame_rate"):
        try:
            num, den = rate.split("/")
            fps = float(num) / float(den) if float(den) else None
        except ValueError:
            pass
    dur = data.get("format", {}).get("duration") or v.get("duration")
    return ProbeResult(
        duration_s=float(dur) if dur else None,
        width=v.get("width"),
        height=v.get("height"),
        fps=fps,
        vcodec=v.get("codec_name"),
        has_audio=any(st.get("codec_type") == "audio" for st in data.get("streams", [])),
    )


def make_thumbnail(video: Path, out: Path, paths: Paths, at_s: float = 1.0) -> bool:
    exe = find_tool("ffmpeg", paths)
    if not exe:
        return False
    try:
        subprocess.run(
            [exe, "-y", "-loglevel", "error", "-ss", f"{at_s:.2f}", "-i", str(video),
             "-frames:v", "1", "-vf", "scale=360:-2", "-q:v", "4", str(out)],
            capture_output=True, timeout=60, creationflags=_NO_WINDOW, check=True,
        )
        return out.is_file()
    except (OSError, subprocess.SubprocessError) as e:
        log.warning("Не удалось сделать превью для %s: %s", video.name, e)
        return False


def safe_filename(name: str) -> str:
    stem = re.sub(r"[^\w\-. ]+", "_", Path(name).stem, flags=re.UNICODE).strip(" .") or "clip"
    return stem[:80]


def title_from_filename(name: str) -> str:
    return re.sub(r"[_\-]+", " ", Path(name).stem).strip()[:120]


def is_inside(child: Path, parent: Path) -> bool:
    try:
        child.resolve().relative_to(parent.resolve())
        return True
    except (ValueError, OSError):
        return False
