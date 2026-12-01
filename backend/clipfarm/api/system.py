from __future__ import annotations

import os
import shutil
from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from .. import __version__
from ..config import AppConfig
from ..schemas import SystemStats
from ..services import media, settings_store
from ..services import system as sysvc
from .deps import get_config, get_session

router = APIRouter(tags=["system"])


@router.get("/health")
def health():
    return {"status": "ok", "version": __version__}


@router.get("/system", response_model=SystemStats)
def system_stats(cfg: Annotated[AppConfig, Depends(get_config)]):
    return sysvc.system_stats(cfg.paths.root)


@router.post("/system/processes/{pid}/kill", status_code=status.HTTP_204_NO_CONTENT)
def kill(pid: int):
    if not sysvc.kill_process(pid):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Процесс не найден среди процессов Clip Farm")


def _dir_size(path: Path) -> tuple[int, int]:
    total = count = 0
    if not path.is_dir():
        return 0, 0
    for root, _dirs, files in os.walk(path):
        for f in files:
            try:
                total += (Path(root) / f).stat().st_size
                count += 1
            except OSError:
                pass
    return total, count


@router.get("/system/disk")
def disk_usage(cfg: Annotated[AppConfig, Depends(get_config)], s: Annotated[Session, Depends(get_session)]):
    """Заполненность диска: всего/занято/свободно и сколько занимают записи, ролики и остальное."""
    settings = settings_store.load_settings(s)
    rec_dir, clips_dir = settings_store.effective_dirs(settings, cfg.paths)
    root = cfg.paths.root
    du = shutil.disk_usage(root)
    rec_b, rec_n = _dir_size(rec_dir)
    clip_b, clip_n = _dir_size(clips_dir)
    app_b, _ = _dir_size(root)
    inside = sum(b for d, b in ((rec_dir, rec_b), (clips_dir, clip_b)) if media.is_inside(d, root))
    rec_limit = min(settings.disk_limit_gb * 1024 ** 3, int(du.total * 0.6))
    return {
        "path": str(root), "total": du.total, "used": du.used, "free": du.free,
        "recordings": rec_b, "recordings_files": rec_n, "clips": clip_b, "clips_files": clip_n,
        "app_other": max(0, app_b - inside), "recordings_limit": rec_limit,
        "keep_h": settings.recordings_keep_h,
    }
