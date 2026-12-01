"""Автопоиск вебки стримера на кадре.

1. YuNet (нейросетевой детектор лиц) по ~14 кадрам ролика; лица группируются по положению —
   так лицо стримера не смешивается с лицами на трансляции турнира, в видео и т.п.
2. Границы вебки ищутся по движению: комната стримера почти неподвижна, а игра вокруг
   всё время меняется. Идём от лица наружу, пока не начнётся «живая» область, и подравниваем
   границу по постоянной линии рамки.
3. Если рамку найти не удалось — аккуратная оценка от размера лица, но только для лица,
   которое видно почти всё время. Сомнения → None (ролик соберётся без верхней вебки).
"""

from __future__ import annotations

import logging
import statistics
import subprocess
from dataclasses import dataclass
from pathlib import Path

log = logging.getLogger("clipfarm.render")
MODEL = Path(__file__).resolve().parent.parent / "assets" / "models" / "face_detection_yunet_2023mar.onnx"
_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)
WIDTH = 960


def _frames(ffmpeg: str, video: Path, duration: float, n: int = 14, width: int = WIDTH):
    import cv2
    import numpy as np

    out = []
    for k in range(n):
        t = duration * (k + 0.5) / n
        r = subprocess.run(
            [ffmpeg, "-loglevel", "error", "-ss", f"{t:.2f}", "-i", str(video), "-frames:v", "1",
             "-vf", f"scale={width}:-2", "-f", "image2pipe", "-vcodec", "png", "-"],
            capture_output=True, timeout=30, creationflags=_NO_WINDOW,
        )
        if r.returncode == 0 and r.stdout:
            img = cv2.imdecode(np.frombuffer(r.stdout, np.uint8), cv2.IMREAD_COLOR)
            if img is not None:
                out.append(img)
    return out


@dataclass
class FaceTrack:
    boxes: list[tuple[float, float, float, float]]

    @property
    def box(self) -> tuple[float, float, float, float]:
        return tuple(statistics.median(b[i] for b in self.boxes) for i in range(4))  # type: ignore[return-value]

    @property
    def center(self) -> tuple[float, float]:
        x, y, w, h = self.box
        return x + w / 2, y + h / 2


def detect_faces(frames, score: float = 0.6) -> list[list[tuple[float, float, float, float]]]:
    import cv2

    H, W = frames[0].shape[:2]
    det = cv2.FaceDetectorYN.create(str(MODEL), "", (W, H), score_threshold=score, nms_threshold=0.3, top_k=20)
    out = []
    for f in frames:
        _, found = det.detect(f)
        out.append([tuple(float(v) for v in r[:4]) for r in (found if found is not None else []) if r[2] >= W / 45])
    return out


def track_faces(per_frame: list[list[tuple]]) -> list[FaceTrack]:
    """Группируем лица разных кадров, если центры близко (< ширины лица)."""
    tracks: list[FaceTrack] = []
    for faces in per_frame:
        used: set[int] = set()
        for b in faces:
            cx, cy = b[0] + b[2] / 2, b[1] + b[3] / 2
            best, dist = None, 1e9
            for i, t in enumerate(tracks):
                if i in used:
                    continue
                tx, ty = t.center
                d = ((tx - cx) ** 2 + (ty - cy) ** 2) ** 0.5
                if d < max(b[2], t.box[2]) * 1.0 and d < dist:
                    best, dist = i, d
            if best is None:
                tracks.append(FaceTrack([b]))
                used.add(len(tracks) - 1)
            else:
                tracks[best].boxes.append(b)
                used.add(best)
    return tracks


def motion_maps(frames):
    """Временная изменчивость (std по кадрам) и постоянные края (минимум силы края по кадрам)."""
    import cv2
    import numpy as np

    grays = [cv2.GaussianBlur(cv2.cvtColor(f, cv2.COLOR_BGR2GRAY).astype(np.float32), (5, 5), 0) for f in frames]
    std = np.std(np.stack(grays), axis=0)
    gx_min = gy_min = None
    for g in grays:
        gx = np.abs(cv2.Sobel(g, cv2.CV_32F, 1, 0, ksize=3))
        gy = np.abs(cv2.Sobel(g, cv2.CV_32F, 0, 1, ksize=3))
        gx_min = gx if gx_min is None else np.minimum(gx_min, gx)
        gy_min = gy if gy_min is None else np.minimum(gy_min, gy)
    return std, gx_min, gy_min


def _walk(profile, start: int, step: int, limit: int, thr: float, run: int = 6) -> int | None:
    """Идём от лица наружу, пока не начнётся «живая» область (игра): run подряд значений выше порога.
    → индекс первого «живого» пикселя; -1 / len — дошли до края кадра; None — не нашли в пределах limit."""
    n = len(profile)
    i, hot = start, 0
    steps = 0
    while 0 <= i < n and steps <= limit:
        hot = hot + 1 if profile[i] > thr else 0
        if hot >= run:
            return i - step * (run - 1)
        i += step
        steps += 1
    if i < 0:
        return -1
    if i >= n:
        return n
    return None


def _snap(profile, pos: int, radius: int = 6) -> int:
    """Подровнять границу по ближайшему постоянному краю (линии рамки)."""
    import numpy as np

    lo, hi = max(0, pos - radius), min(len(profile), pos + radius + 1)
    if hi <= lo:
        return pos
    seg = np.asarray(profile[lo:hi])
    return lo + int(seg.argmax()) if seg.max() > 12 else pos


def find_overlay(std, gx, gy, face: tuple[float, float, float, float]) -> tuple[tuple[int, int, int, int], int] | None:
    """Вебка — «спокойный» прямоугольник вокруг лица, игра вокруг — «живая». Ищем, где кончается спокойствие.
    → ((x0,y0,x1,y1), сколько сторон упёрлись в живую область, а не в край кадра)."""
    import numpy as np

    H, W = std.shape
    fx, fy, fw, fh = face
    live = float(np.median(std))
    thr = max(5.0, live * 0.45)
    if live < 6:  # почти весь кадр неподвижен (Just Chatting, меню) — по движению не определить
        return None
    reach_x, reach_y = int(fw * 9), int(fh * 7)
    band_r = slice(int(max(0, fy - fh * 0.2)), int(min(H, fy + fh * 1.2)))
    band_c = slice(int(max(0, fx - fw * 0.2)), int(min(W, fx + fw * 1.2)))
    colp = std[band_r].mean(axis=0)
    rowp = std[:, band_c].mean(axis=1)
    l = _walk(colp, int(fx - fw * 0.35), -1, reach_x, thr)
    r = _walk(colp, int(fx + fw * 1.35), +1, reach_x, thr)
    t = _walk(rowp, int(fy - fh * 0.35), -1, reach_y, thr)
    b = _walk(rowp, int(fy + fh * 1.4), +1, reach_y, thr)
    real = sum(1 for v, edge in ((l, -1), (r, W), (t, -1), (b, H)) if v is not None and v != edge)
    if real < 2:
        return None
    ex0, ey0, ex1, ey1 = _estimate(face, W, H)
    gcol = gx[band_r].mean(axis=0)
    grow = gy[:, band_c].mean(axis=1)
    x0 = ex0 if l is None else 0 if l == -1 else _snap(gcol, l + 1)
    x1 = ex1 if r is None else W if r == W else _snap(gcol, r)
    y0 = ey0 if t is None else 0 if t == -1 else _snap(grow, t + 1)
    y1 = ey1 if b is None else H if b == H else _snap(grow, b)
    return (int(x0), int(y0), int(x1), int(y1)), real


def _plausible(rect: tuple[int, int, int, int], face, W: int, H: int) -> bool:
    x0, y0, x1, y1 = rect
    w, h = x1 - x0, y1 - y0
    if w <= 0 or h <= 0:
        return False
    fw = face[2]
    return (0.45 <= w / h <= 3.0 and 0.05 <= fw / w <= 0.7 and w * h <= 0.5 * W * H
            and x0 <= face[0] and x1 >= face[0] + fw and y0 <= face[1] + face[3] * 0.3 and y1 >= face[1] + face[3])


def _estimate(face, W: int, H: int) -> tuple[int, int, int, int]:
    fx, fy, fw, fh = face
    cx, cy = fx + fw / 2, fy + fh / 2
    w = min(W, fw * 3.0)
    h = min(H, w * 9 / 16 * 1.2)
    x = min(max(0, cx - w / 2), W - w)
    y = min(max(0, cy - h * 0.45), H - h)
    return int(x), int(y), int(x + w), int(y + h)


def locate(frames) -> tuple[dict | None, str]:
    """Основная логика на готовых кадрах (удобно тестировать). → (rect в долях | None, пояснение)."""
    if len(frames) < 3:
        return None, "мало кадров"
    H, W = frames[0].shape[:2]
    tracks = [t for t in track_faces(detect_faces(frames)) if len(t.boxes) >= max(3, len(frames) * 0.25)]
    if not tracks:
        return None, "лицо в кадре почти не видно"
    std, gx, gy = motion_maps(frames)
    best: tuple[float, tuple[int, int, int, int], str] | None = None
    for t in tracks:
        face = t.box
        presence = len(t.boxes) / len(frames)
        ov = find_overlay(std, gx, gy, face)
        if ov and _plausible(ov[0], face, W, H) and ov[1] >= 2:
            rect, how = ov[0], f"граница по движению ({ov[1]} из 4 сторон)"
            score = presence * 2 + ov[1] * 0.5 + face[2] / W * 4
        elif presence >= 0.4:
            rect, how = _estimate(face, W, H), "оценка по лицу"
            score = presence + face[2] / W * 4
        else:
            continue
        if best is None or score > best[0]:
            best = (score, rect, how)
    if best is None:
        return None, "не удалось найти рамку вебки"
    x0, y0, x1, y1 = best[1]
    rect = {"x": round(x0 / W, 4), "y": round(y0 / H, 4), "w": round((x1 - x0) / W, 4), "h": round((y1 - y0) / H, 4)}
    return rect, best[2]


def detect_webcam(ffmpeg: str, video: Path, duration: float) -> dict | None:
    """Прямоугольник вебки в долях кадра {x,y,w,h} или None."""
    try:
        import cv2  # noqa: F401
    except ImportError:
        return None
    frames = _frames(ffmpeg, video, max(duration, 1.0))
    rect, how = locate(frames)
    if rect:
        log.info("Найдена вебка: %s — %s", rect, how)
    else:
        log.info("Вебка не найдена: %s", how)
    return rect


def face_in_rect(ffmpeg: str, video: Path, duration: float, rect: dict, n: int = 6) -> bool:
    """Есть ли лицо внутри сохранённой области вебки на этом ролике (стример мог уйти/сменить сцену)."""
    try:
        import cv2  # noqa: F401
    except ImportError:
        return True
    frames = _frames(ffmpeg, video, max(duration, 1.0), n=n)
    if not frames:
        return True
    H, W = frames[0].shape[:2]
    x0, y0 = rect["x"] * W, rect["y"] * H
    x1, y1 = x0 + rect["w"] * W, y0 + rect["h"] * H
    for faces in detect_faces(frames, score=0.6):
        for fx, fy, fw, fh in faces:
            cx, cy = fx + fw / 2, fy + fh / 2
            if x0 <= cx <= x1 and y0 <= cy <= y1:
                return True
    return False


def region_is_calm(ffmpeg: str, video: Path, duration: float, rect: dict, n: int = 8) -> bool:
    """Область похожа на вебку (комната почти неподвижна, а игра вокруг живая), даже если лица сейчас не видно:
    стример отошёл, смотрит вниз или в сторону."""
    try:
        import numpy  # noqa: F401
    except ImportError:
        return False
    frames = _frames(ffmpeg, video, max(duration, 1.0), n=n)
    if len(frames) < 3:
        return False
    std, _, _ = motion_maps(frames)
    return calm_inside(std, rect)


def calm_inside(std, rect: dict) -> bool:
    import numpy as np

    H, W = std.shape
    x0, y0 = int(rect["x"] * W), int(rect["y"] * H)
    x1, y1 = int(x0 + rect["w"] * W), int(y0 + rect["h"] * H)
    if x1 - x0 < 8 or y1 - y0 < 8:
        return False
    inside = float(np.median(std[y0:y1, x0:x1]))
    mask = np.ones_like(std, dtype=bool)
    mask[y0:y1, x0:x1] = False
    outside = float(np.median(std[mask])) if mask.any() else 0.0
    return outside >= 6 and inside < outside * 0.4
