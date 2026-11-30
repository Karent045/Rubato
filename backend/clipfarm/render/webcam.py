"""Автопоиск вебки стримера на кадре: детектор лиц OpenCV по нескольким кадрам +
расширение области лица до типичного размера оверлея вебки."""

from __future__ import annotations

import logging
import statistics
import subprocess
from pathlib import Path

log = logging.getLogger("clipfarm.render")
MODEL = Path(__file__).resolve().parent.parent / "assets" / "models" / "face_detection_yunet_2023mar.onnx"
_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def _frames(ffmpeg: str, video: Path, duration: float, n: int = 8, width: int = 960):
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


def detect_webcam(ffmpeg: str, video: Path, duration: float) -> dict | None:
    """Прямоугольник вебки в долях кадра {x,y,w,h} или None, если лицо не найдено."""
    try:
        import cv2
    except ImportError:
        return None
    frames = _frames(ffmpeg, video, max(duration, 1.0))
    if not frames:
        return None
    H, W = frames[0].shape[:2]
    # YuNet (OpenCV Zoo, MIT) — нейросетевой детектор лиц, ~230 КБ, работает на CPU за миллисекунды
    det = cv2.FaceDetectorYN.create(str(MODEL), "", (W, H), score_threshold=0.75, nms_threshold=0.3, top_k=20)
    faces = []
    for f in frames:
        _, found = det.detect(f)
        if found is not None and len(found):
            best = max(found, key=lambda r: r[2] * r[3])  # самое крупное лицо кадра
            if best[2] >= W / 40:
                faces.append(tuple(float(v) for v in best[:4]))
    if len(faces) < max(2, len(frames) // 3):
        return None  # лицо видно редко — скорее всего это не вебка, а игра
    fx = statistics.median(r[0] for r in faces)
    fy = statistics.median(r[1] for r in faces)
    fw = statistics.median(r[2] for r in faces)
    fh = statistics.median(r[3] for r in faces)
    cx, cy = fx + fw / 2, fy + fh / 2
    # типичный оверлей вебки: лицо ~1/3 ширины, кадр 16:9 → расширяем
    w = min(W, fw * 3.4)
    h = min(H, w * 9 / 16 * 1.15)
    x = min(max(0, cx - w / 2), W - w)
    y = min(max(0, cy - h * 0.45), H - h)
    rect = {"x": round(x / W, 4), "y": round(y / H, 4), "w": round(w / W, 4), "h": round(h / H, 4)}
    log.info("Найдена вебка: %s (лицо на %d из %d кадров)", rect, len(faces), len(frames))
    return rect
