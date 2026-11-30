"""Точка входа: `python -m clipfarm --port 8765`.

Tauri запускает этот процесс сам, передаёт порт, папку данных, PID родителя
и токен (через переменную окружения CLIPFARM_TOKEN).
"""

from __future__ import annotations

import argparse
import logging
import os
import sys
import threading
import time
from pathlib import Path

import psutil
import uvicorn

from .app import create_app
from .config import AppConfig, Paths, default_data_dir


def _watch_parent(pid: int, server: uvicorn.Server) -> None:
    """Если Tauri-процесс умер (краш, kill) — корректно гасим бэкенд, не оставляя сирот."""
    while not server.should_exit:
        if not psutil.pid_exists(pid):
            logging.getLogger("clipfarm").warning("Родительский процесс %d завершился — остановка", pid)
            server.should_exit = True
            return
        time.sleep(2)


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="clipfarm")
    p.add_argument("--host", default=os.environ.get("CLIPFARM_HOST", "127.0.0.1"))
    p.add_argument("--port", type=int, default=int(os.environ.get("PORT", "8765")))
    p.add_argument("--web-dir", type=Path, default=os.environ.get("CLIPFARM_WEB_DIR") or None,
                   help="папка собранного веб-интерфейса (серверный режим)")
    p.add_argument("--data-dir", type=Path, default=os.environ.get("CLIPFARM_DATA_DIR") or None)
    p.add_argument("--parent-pid", type=int, default=None)
    args = p.parse_args(argv)

    password = os.environ.get("CLIPFARM_PASSWORD") or None
    if args.host not in ("127.0.0.1", "localhost", "::1") and not password:
        print("Чтобы открыть Clip Farm в сети, задайте пароль: переменная окружения CLIPFARM_PASSWORD", file=sys.stderr)
        return 2
    if password and len(password) < 8:
        print("CLIPFARM_PASSWORD должен быть не короче 8 символов", file=sys.stderr)
        return 2

    config = AppConfig(
        paths=Paths((args.data_dir or default_data_dir()).resolve()),
        token=os.environ.get("CLIPFARM_TOKEN") or None,
        parent_pid=args.parent_pid,
        port=args.port,
        password=password,
        web_dir=Path(args.web_dir).resolve() if args.web_dir else None,
        public_url=os.environ.get("CLIPFARM_PUBLIC_URL") or None,
    )
    app = create_app(config)
    server = uvicorn.Server(
        uvicorn.Config(app, host=args.host, port=args.port, log_level="info", access_log=False, log_config=None)
    )
    if args.parent_pid:
        threading.Thread(target=_watch_parent, args=(args.parent_pid, server), daemon=True).start()
    server.run()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
