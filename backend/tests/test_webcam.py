"""Поиск вебки: граница по движению, разделение лиц, отказ при сомнениях."""

from __future__ import annotations

import numpy as np

from clipfarm.render.webcam import _plausible, find_overlay, motion_maps, track_faces

H, W = 540, 960
CAM = (690, 290, 930, 455)  # x0, y0, x1, y1 — вебка справа


def _frames(n=12, seed=1, cam=CAM):
    rng = np.random.default_rng(seed)
    room = rng.integers(40, 200, (H, W, 3), dtype=np.uint8)  # «комната» — неподвижная текстура
    out = []
    for _ in range(n):
        f = np.zeros((H, W, 3), np.uint8)
        for _ in range(60):  # «игра»: каждый кадр новые пятна
            x, y = rng.integers(0, W - 80), rng.integers(0, H - 80)
            f[y:y + rng.integers(20, 80), x:x + rng.integers(20, 80)] = rng.integers(0, 255, 3)
        x0, y0, x1, y1 = cam
        f[y0:y1, x0:x1] = room[y0:y1, x0:x1]
        f[y0 - 2:y0, x0:x1] = f[y1:y1 + 2, x0:x1] = 255  # рамка
        f[y0:y1, x0 - 2:x0] = f[y0:y1, x1:x1 + 2] = 255
        out.append(f)
    return out


def test_overlay_found_by_motion():
    std, gx, gy = motion_maps(_frames())
    face = (785.0, 320.0, 55.0, 65.0)
    res = find_overlay(std, gx, gy, face)
    assert res is not None
    (x0, y0, x1, y1), real = res
    assert real == 4
    for got, want in zip((x0, y0, x1, y1), CAM):
        assert abs(got - want) <= 6, (got, want)
    assert _plausible((x0, y0, x1, y1), face, W, H)


def test_corner_cam_touches_frame_edge():
    cam = (720, 360, W, H)
    std, gx, gy = motion_maps(_frames(cam=(720, 360, W - 2, H - 2)))
    res = find_overlay(std, gx, gy, (820.0, 400.0, 50.0, 60.0))
    assert res is not None
    (x0, y0, x1, y1), _ = res
    assert abs(x0 - cam[0]) <= 6 and abs(y0 - cam[1]) <= 6 and x1 >= W - 4 and y1 >= H - 4


def test_static_scene_gives_up():
    still = [np.full((H, W, 3), 90, np.uint8) for _ in range(8)]
    std, gx, gy = motion_maps(still)
    assert find_overlay(std, gx, gy, (400.0, 200.0, 60.0, 70.0)) is None


def test_faces_from_different_places_are_not_mixed():
    streamer = (800.0, 330.0, 50.0, 60.0)
    pro = (500.0, 420.0, 30.0, 36.0)  # лицо игрока на трансляции турнира
    per = [[streamer, pro] if i % 2 else [streamer] for i in range(10)]
    tracks = sorted(track_faces(per), key=lambda t: -len(t.boxes))
    assert len(tracks) == 2 and len(tracks[0].boxes) == 10 and len(tracks[1].boxes) == 5
    assert tracks[0].box == streamer


def test_big_room_cam_with_small_face():
    cam = (560, 120, 950, 400)  # вебка на пол-экрана, видна вся комната
    std, gx, gy = motion_maps(_frames(cam=cam, seed=3))
    face = (735.0, 200.0, 26.0, 32.0)
    res = find_overlay(std, gx, gy, face)
    assert res is not None
    rect, real = res
    assert real >= 3
    for got, want in zip(rect, cam):
        assert abs(got - want) <= 12, (rect, cam)  # узкая полоска игры у края кадра может «прилипнуть»
    assert _plausible(rect, face, W, H)


def test_cam_next_to_static_banner_still_found():
    frames = _frames(seed=5)
    for f in frames:  # неподвижный баннер спонсора вплотную слева от вебки
        f[300:445, 560:688] = 200
    std, gx, gy = motion_maps(frames)
    res = find_overlay(std, gx, gy, (785.0, 320.0, 55.0, 65.0))
    assert res is not None
    (x0, y0, x1, y1), _ = res
    assert abs(x1 - CAM[2]) <= 6 and abs(y0 - CAM[1]) <= 6 and x0 <= CAM[0] + 6  # баннер может прилипнуть — не страшно


def test_calm_region_recognized_without_face():
    from clipfarm.render.webcam import calm_inside

    std, _, _ = motion_maps(_frames(seed=9))
    cam = {"x": CAM[0] / W, "y": CAM[1] / H, "w": (CAM[2] - CAM[0]) / W, "h": (CAM[3] - CAM[1]) / H}
    assert calm_inside(std, cam)
    assert not calm_inside(std, {"x": 0.05, "y": 0.1, "w": 0.3, "h": 0.3})  # кусок игры
