"""Процессы на ПК (только дочерние процессы бэкенда) и загрузка системы."""

from __future__ import annotations

import os
import shutil
import subprocess
from datetime import datetime, timezone
from pathlib import Path

import psutil

from ..schemas import ProcessOut, SystemStats

_KINDS = {"streamlink": "streamlink", "ffmpeg": "ffmpeg", "ffprobe": "ffmpeg", "whisper": "whisper"}


def _classify(name: str, cmdline: list[str]) -> str:
    low = (name + " " + " ".join(cmdline[:3])).lower()
    for needle, kind in _KINDS.items():
        if needle in low:
            return kind
    return "other"


def managed_processes() -> list[psutil.Process]:
    try:
        return psutil.Process(os.getpid()).children(recursive=True)
    except psutil.Error:
        return []


def list_processes() -> list[ProcessOut]:
    out: list[ProcessOut] = []
    for p in managed_processes():
        try:
            with p.oneshot():
                cmd = p.cmdline()
                out.append(
                    ProcessOut(
                        pid=p.pid,
                        name=p.name(),
                        kind=_classify(p.name(), cmd),
                        cmdline=" ".join(cmd)[:500],
                        cpu_percent=p.cpu_percent(interval=None),
                        memory_mb=round(p.memory_info().rss / 1024 / 1024, 1),
                        started_at=datetime.fromtimestamp(p.create_time(), tz=timezone.utc),
                    )
                )
        except psutil.Error:
            continue
    return out


def kill_process(pid: int) -> bool:
    """Убить можно только собственный дочерний процесс — не произвольный PID в системе."""
    for p in managed_processes():
        if p.pid == pid:
            try:
                for c in p.children(recursive=True):
                    c.kill()
                p.kill()
                return True
            except psutil.NoSuchProcess:
                return True
    return False


def _gpu_stats() -> list[dict]:
    exe = shutil.which("nvidia-smi")
    if not exe:
        return []
    try:
        res = subprocess.run(
            [exe, "--query-gpu=name,utilization.gpu,memory.used,memory.total", "--format=csv,noheader,nounits"],
            capture_output=True, text=True, timeout=3,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    except (OSError, subprocess.SubprocessError):
        return []
    gpus = []
    for line in res.stdout.strip().splitlines():
        parts = [x.strip() for x in line.split(",")]
        if len(parts) == 4:
            try:
                gpus.append({"name": parts[0], "util": float(parts[1]),
                             "mem_used_mb": float(parts[2]), "mem_total_mb": float(parts[3])})
            except ValueError:
                continue
    return gpus


def system_stats(data_dir: Path) -> SystemStats:
    du = shutil.disk_usage(data_dir)
    gb = 1024 ** 3
    return SystemStats(
        cpu_percent=psutil.cpu_percent(interval=None),
        memory_percent=psutil.virtual_memory().percent,
        disk_total_gb=round(du.total / gb, 1),
        disk_used_gb=round(du.used / gb, 1),
        disk_free_gb=round(du.free / gb, 1),
        data_dir_size_gb=None,  # считается фоново в этапе 2 (автоочистка)
        gpu=_gpu_stats(),
        processes=list_processes(),
    )
