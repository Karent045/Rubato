"""Сборка вертикального ролика 1080×1920 одним вызовом ffmpeg.

Слои (снизу вверх): раскладка (вебка сверху + игра / размытый фон / кроп) → баннер в середине
ролика (скруглённые углы, тень, анимация появления) → заголовок-хук (PNG из PIL) → субтитры по
словам (ASS, libass) → полоса прогресса. Звук нормализуется (loudnorm, −14 LUFS как у платформ).
Тот же граф используется для живого предпросмотра одного кадра.
"""

from __future__ import annotations

import logging
import os
import re
import shutil
import subprocess
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

from .styles import Style

log = logging.getLogger("clipfarm.render")
_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)

W, H, FPS = 1080, 1920, 30


@dataclass
class BannerSpec:
    path: Path
    kind: str  # image | gif | video
    src_w: int
    src_h: int
    start: float
    duration: float
    width_pct: int = 92
    y_center: int | None = None  # px; None = центр игровой области
    anim: str = "slide"  # slide | pop | fade | none
    radius: int = 28
    has_alpha: bool = False


@dataclass
class RenderSpec:
    source: Path
    src_w: int
    src_h: int
    duration: float
    has_audio: bool
    layout: str  # webcam_top | blur_center | crop | vertical
    style: Style
    title: str = ""
    title_mode: str = "always"  # always | hook | off
    title_font: Path | None = None
    cam_rect: dict | None = None
    cam_height_pct: int = 33
    subs_ass: Path | None = None
    fonts_dir: Path | None = None
    banner: BannerSpec | None = None
    quality: str = "fast"
    notes: list[str] = field(default_factory=list)

    @property
    def cam_h(self) -> int:
        return int(round(H * self.cam_height_pct / 100 / 2) * 2)


def even(x: float) -> int:
    return max(2, int(round(x / 2)) * 2)


def ffpath(p: Path) -> str:
    """Путь для аргумента фильтра ffmpeg (Windows: C\\:/...)."""
    return str(p).replace("\\", "/").replace(":", "\\:").replace("'", "\\'").replace(",", "\\,")


# ---------- кодировщик ----------

_encoder_cache: dict[str, str] = {}


def pick_encoder(ffmpeg: str) -> str:
    if ffmpeg in _encoder_cache:
        return _encoder_cache[ffmpeg]
    enc = "libx264"
    try:
        r = subprocess.run(
            [ffmpeg, "-loglevel", "error", "-f", "lavfi", "-i", "color=black:s=256x256:d=0.2", "-c:v", "h264_nvenc",
             "-f", "null", "-"], capture_output=True, timeout=20, creationflags=_NO_WINDOW,
        )
        if r.returncode == 0:
            enc = "h264_nvenc"
    except (OSError, subprocess.SubprocessError):
        pass
    _encoder_cache[ffmpeg] = enc
    log.info("Видеокодировщик: %s", enc)
    return enc


# ---------- вспомогательные картинки ----------

def rounded_mask(w: int, h: int, r: int, path: Path) -> None:
    m = Image.new("L", (w, h), 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, w - 1, h - 1), radius=r, fill=255)
    m.save(path)


def shadow_png(w: int, h: int, r: int, pad: int, path: Path) -> None:
    img = Image.new("RGBA", (w + pad * 2, h + pad * 2), (0, 0, 0, 0))
    ImageDraw.Draw(img).rounded_rectangle((pad, pad + pad // 3, pad + w, pad + h + pad // 3), radius=r, fill=(0, 0, 0, 170))
    img.filter(ImageFilter.GaussianBlur(pad / 2.2)).save(path)


# ---------- граф ----------

def game_window(src_w: int, src_h: int, gameh: int, cam: tuple[int, int, int, int]) -> tuple[int, int, int, int]:
    """Окно игры нужной пропорции, по возможности не задевающее вебку (она уже показана сверху).
    Оверлей вебки обычно шире найденного лица — обходим с запасом."""
    aspect = W / gameh
    gh = src_h
    gw = even(min(src_w, gh * aspect))
    cx, cy, cw, ch = cam
    pad_x = cw * 0.35
    c_l, c_r = cx - pad_x, cx + cw + pad_x
    center = (src_w - gw) // 2
    candidates = sorted({center, max(0, int(c_l) - gw), min(src_w - gw, int(c_r))}, key=lambda x: abs(x - center))
    for x in candidates:
        x = max(0, min(src_w - gw, x))
        if x + gw <= c_l or x >= c_r:
            if abs(x - center) <= src_w * 0.22:  # не уезжаем слишком далеко от центра действия
                return even(x), 0, gw, even(gh)
    return even(center), 0, gw, even(gh)


def _layout(spec: RenderSpec) -> tuple[str, str]:
    """Фильтры раскладки: [0:v] → [base]."""
    lay = spec.layout
    if lay in ("vertical", "crop"):
        return (f"[0:v]scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},setsar=1,fps={FPS}[base]", lay)
    if lay == "webcam_top" and spec.cam_rect:
        r = spec.cam_rect
        cx, cy = even(r["x"] * spec.src_w), even(r["y"] * spec.src_h)
        cw, ch = even(r["w"] * spec.src_w), even(r["h"] * spec.src_h)
        cw, ch = min(cw, spec.src_w - cx), min(ch, spec.src_h - cy)
        camh = spec.cam_h
        gameh = H - camh
        gx, gy, gw, gh = game_window(spec.src_w, spec.src_h, gameh, (cx, cy, cw, ch))
        return (
            f"[0:v]split=2[c][g];"
            f"[c]crop={cw}:{ch}:{cx}:{cy},scale={W}:{camh}:force_original_aspect_ratio=increase,crop={W}:{camh},setsar=1[cam];"
            f"[g]crop={gw}:{gh}:{gx}:{gy},scale={W}:{gameh},setsar=1[gm];"
            f"[cam][gm]vstack=inputs=2,fps={FPS}[base]",
            "webcam_top",
        )
    # размытый фон + видео по центру
    fg_w = W
    fg_h = even(W * spec.src_h / spec.src_w * 1.0)
    if fg_h < H * 0.42:  # совсем низкое видео — чуть увеличиваем с обрезкой по бокам
        fg_h = even(H * 0.42)
    return (
        f"[0:v]split=2[a][b];"
        f"[a]scale={W // 4}:{H // 4}:force_original_aspect_ratio=increase,crop={W // 4}:{H // 4},gblur=sigma=12,"
        f"eq=brightness=-0.08:saturation=1.25,scale={W}:{H},setsar=1[bg];"
        f"[b]scale={fg_w}:{fg_h}:force_original_aspect_ratio=increase,crop={fg_w}:{fg_h},setsar=1[fg];"
        f"[bg][fg]overlay=(W-w)/2:(H-h)/2,fps={FPS}[base]",
        "blur_center",
    )


def banner_box(b: BannerSpec, layout: str, cam_h: int, dur: float) -> tuple[float, float, int, int, int, int]:
    """Где и когда стоит баннер: (start, end, x, y, w, h) в пикселях кадра 1080×1920."""
    bw = even(W * b.width_pct / 100)
    bh = even(bw * b.src_h / max(1, b.src_w))
    S = max(0.0, min(b.start, max(0.0, dur - 1.0)))
    D = max(1.0, min(b.duration, dur - S))
    if b.y_center is not None:
        yc = b.y_center
    elif layout == "webcam_top":
        yc = cam_h + (H - cam_h) // 2
    else:
        yc = H // 2
    y0 = int(min(max(0, yc - bh / 2), H - bh))
    return S, S + D, (W - bw) // 2, y0, bw, bh


def title_y(spec: RenderSpec, layout: str, title_h: int) -> int:
    if layout == "webcam_top":
        return spec.cam_h + 26  # сразу под линией раздела, как в топовых нарезках
    return int(H * 0.12)


def build(spec: RenderSpec, out: Path, work: Path, ffmpeg: str, *, preview_at: float | None = None) -> list[str]:
    work.mkdir(parents=True, exist_ok=True)
    args: list[str] = [ffmpeg, "-y", "-hide_banner", "-loglevel", "error"]
    inputs: list[list[str]] = [["-i", str(spec.source)]]
    chains: list[str] = []
    layout_f, layout = _layout(spec)
    chains.append(layout_f)
    cur = "base"
    dur = spec.duration
    idx = 1

    # ----- баннер -----
    b = spec.banner
    if b:
        S, E, x0, y0, bw, bh = banner_box(b, layout, spec.cam_h, dur)
        D = E - S
        if b.kind == "image":
            inputs.append(["-loop", "1", "-framerate", str(FPS), "-t", f"{D:.3f}", "-i", str(b.path)])
        else:  # gif / видео — зацикливаем на время показа
            inputs.append(["-stream_loop", "-1", "-t", f"{D:.3f}", "-i", str(b.path)])
        bi = idx
        idx += 1
        chain = f"[{bi}:v]fps={FPS},scale={bw}:{bh},format=rgba"
        use_mask = b.radius > 0 and not b.has_alpha
        if use_mask:
            mask = work / "banner_mask.png"
            rounded_mask(bw, bh, b.radius, mask)
            inputs.append(["-loop", "1", "-framerate", str(FPS), "-t", f"{D:.3f}", "-i", str(mask)])
            mi = idx
            idx += 1
            chains.append(f"[{mi}:v]format=gray,scale={bw}:{bh}[bm]")
            chain += "[bs];[bs][bm]alphamerge"
        anim = b.anim
        fade = ""
        if anim in ("fade", "pop"):
            fade = f",fade=t=in:st={S:.3f}:d=0.3:alpha=1,fade=t=out:st={E - 0.3:.3f}:d=0.3:alpha=1"
        chains.append(chain + f",setpts=PTS-STARTPTS+{S:.3f}/TB{fade}[bn]")
        p_in = f"min(1,max(0,(t-{S:.3f})/0.45))"
        p_out = f"min(1,max(0,(t-{E - 0.35:.3f})/0.35))"
        if anim == "slide":
            xexpr = f"{x0}+W*pow(1-{p_in},3)-W*pow({p_out},3)"
            yexpr = str(y0)
        elif anim == "pop":
            xexpr = str(x0)
            yexpr = f"{y0}+60*pow(1-{p_in},3)"
        else:
            xexpr, yexpr = str(x0), str(y0)
        enable = f"between(t,{S:.3f},{E:.3f})"
        if use_mask:  # мягкая тень под карточкой
            pad = 40
            sh = work / "banner_shadow.png"
            shadow_png(bw, bh, b.radius, pad, sh)
            inputs.append(["-loop", "1", "-framerate", str(FPS), "-t", f"{dur:.3f}", "-i", str(sh)])
            si = idx
            idx += 1
            sfade = (f",fade=t=in:st={S:.3f}:d=0.3:alpha=1,fade=t=out:st={E - 0.3:.3f}:d=0.3:alpha=1"
                     if anim in ("fade", "pop") else "")
            chains.append(f"[{si}:v]format=rgba{sfade}[shd]")
            chains.append(f"[{cur}][shd]overlay=x='{xexpr}-{pad}':y='{yexpr}-{pad}':enable='{enable}'[v_sh]")
            cur = "v_sh"
        chains.append(f"[{cur}][bn]overlay=x='{xexpr}':y='{yexpr}':enable='{enable}':eof_action=pass[v_bn]")
        cur = "v_bn"

    # ----- заголовок -----
    if spec.title and spec.title_mode != "off" and spec.title_font:
        from .text import render_title

        img = render_title(spec.title, spec.title_font, spec.style.title, max_w=W - 90)
        if img:
            tp = work / "title.png"
            img.save(tp)
            T = dur if spec.title_mode == "always" else min(dur, 3.0)
            ty = title_y(spec, layout, img.height)
            inputs.append(["-loop", "1", "-framerate", str(FPS), "-t", f"{T:.3f}", "-i", str(tp)])
            ti = idx
            idx += 1
            a = spec.style.title.animation
            tf = f"[{ti}:v]format=rgba"
            if a in ("fade", "pop"):
                tf += ",fade=t=in:st=0:d=0.25:alpha=1"
            if spec.title_mode == "hook":
                tf += f",fade=t=out:st={max(0, T - 0.3):.3f}:d=0.3:alpha=1"
            chains.append(tf + "[ttl]")
            xexpr, yexpr = "(W-w)/2", str(ty)
            if a == "pop":
                yexpr = f"{ty}+40*pow(1-min(1,t/0.3),3)"
            elif a == "slide":
                xexpr = "(W-w)/2-W*pow(1-min(1,t/0.35),3)"
            chains.append(f"[{cur}][ttl]overlay=x='{xexpr}':y='{yexpr}':enable='lte(t,{T:.3f})':eof_action=pass[v_t]")
            cur = "v_t"

    # ----- субтитры -----
    if spec.subs_ass and spec.subs_ass.is_file():
        fd = f":fontsdir={ffpath(spec.fonts_dir)}" if spec.fonts_dir else ""
        chains.append(f"[{cur}]ass=filename={ffpath(spec.subs_ass)}{fd}[v_s]")
        cur = "v_s"

    # ----- полоса прогресса -----
    if spec.style.progress_bar:
        col = spec.style.progress_color.lstrip("#")
        inputs.append(["-f", "lavfi", "-t", f"{dur:.3f}", "-i", f"color=c=0x{col}:s={W}x10:r={FPS}"])
        pi = idx
        idx += 1
        chains.append(f"[{cur}][{pi}:v]overlay=x='-w+w*t/{dur:.3f}':y=H-h:eof_action=pass[v_p]")
        cur = "v_p"

    if preview_at is not None:
        chains.append(f"[{cur}]scale=540:960[vout]")
    else:
        chains.append(f"[{cur}]format=yuv420p[vout]")

    for inp in inputs:
        args += inp
    args += ["-filter_complex", ";".join(chains), "-map", "[vout]"]

    if preview_at is not None:
        args += ["-ss", f"{max(0.0, min(preview_at, dur - 0.05)):.3f}", "-frames:v", "1", "-q:v", "3", str(out)]
        return args

    if spec.has_audio:
        args += ["-map", "0:a:0", "-af", "loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000", "-c:a", "aac", "-b:a", "160k"]
    enc = pick_encoder(ffmpeg)
    if enc == "h264_nvenc":
        args += ["-c:v", "h264_nvenc", "-preset", "p6" if spec.quality == "best" else "p4", "-cq", "20", "-b:v", "0"]
    else:
        from ..services.media import low_power

        preset = "medium" if spec.quality == "best" else ("superfast" if low_power() else "veryfast")
        args += ["-c:v", "libx264", "-preset", preset, "-crf", "20"]
        # Слабый сервер (Render Starter, 512 МБ): меньше потоков — меньше памяти на буферы кодера.
        threads = os.environ.get("CLIPFARM_FFMPEG_THREADS")
        if threads and threads.isdigit():
            args += ["-threads", threads, "-x264-params", "rc-lookahead=10"]
    args += ["-r", str(FPS), "-t", f"{dur:.3f}", "-movflags", "+faststart", "-progress", "pipe:1", "-nostats", str(out)]
    return args


_TIME = re.compile(r"out_time_us=(\d+)")


def run(args: list[str], duration: float, on_progress: Callable[[float], None] | None = None,
        should_stop: Callable[[], bool] | None = None, timeout: float = 3600) -> None:
    proc = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                            creationflags=_NO_WINDOW)
    try:
        assert proc.stdout
        for line in proc.stdout:
            m = _TIME.search(line)
            if m and on_progress and duration > 0:
                on_progress(min(0.999, int(m.group(1)) / 1e6 / duration))
            if should_stop and should_stop():
                proc.kill()
                raise RuntimeError("Рендер остановлен")
        proc.wait(timeout=timeout)
    finally:
        if proc.poll() is None:
            proc.kill()
    if proc.returncode != 0:
        err = (proc.stderr.read() if proc.stderr else "")[-1500:]
        raise RuntimeError(f"ffmpeg завершился с ошибкой {proc.returncode}: {err.strip()}")


def preview(args: list[str], timeout: float = 60) -> None:
    r = subprocess.run(args, capture_output=True, text=True, timeout=timeout, creationflags=_NO_WINDOW)
    if r.returncode != 0:
        raise RuntimeError(r.stderr[-1500:].strip() or f"ffmpeg {r.returncode}")


def copy_font(src: Path, fonts_dir: Path) -> None:
    fonts_dir.mkdir(parents=True, exist_ok=True)
    dst = fonts_dir / src.name
    if not dst.exists():
        shutil.copy2(src, dst)
