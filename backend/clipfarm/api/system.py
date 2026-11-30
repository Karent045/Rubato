from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status

from .. import __version__
from ..config import AppConfig
from ..schemas import SystemStats
from ..services import system as sysvc
from .deps import get_config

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
