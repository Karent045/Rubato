from __future__ import annotations

import hmac
import logging
from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from . import __version__
from .api import oauth_router, router
from .config import AppConfig
from .db import Database
from .logging_setup import prune_db_logs, setup_logging
from .secrets import SecretStore
from .services.accounts import AccountService
from .services.moments import TwitchService
from .workers.editor import EditorWorker
from .workers.publisher import PublisherWorker
from .workers.recorder import RecorderWorker
from .workers.renderer import RenderWorker
from .workers.supervisor import Supervisor
from .workers.telegram import TelegramWorker

log = logging.getLogger("clipfarm")

TAURI_ORIGINS = [
    "http://localhost:1420",  # vite dev
    "http://127.0.0.1:1420",
    "tauri://localhost",  # macOS/Linux
    "http://tauri.localhost",  # Windows (WebView2)
    "https://tauri.localhost",
]
TOKEN_HEADER = "X-ClipFarm-Token"


def session_token(config: AppConfig) -> str | None:
    """Токен веб-сессии — производный от пароля: смена пароля разлогинивает все устройства."""
    if not config.password:
        return None
    import hashlib

    return hashlib.sha256(f"clipfarm-session:{config.password}:{config.paths.root}".encode()).hexdigest()


def create_app(
    config: AppConfig,
    *,
    secrets: SecretStore | None = None,
    start_workers: bool = True,
    http_factory=None,
    music_transport: httpx.AsyncBaseTransport | None = None,
    recorder_opener=None,
    llm_http: httpx.Client | None = None,
    telegram_transport: httpx.AsyncBaseTransport | None = None,
) -> FastAPI:
    config.paths.ensure()
    db = Database(config.paths.db)
    db.create_all()
    db_log = setup_logging(config.paths.logs, db)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        prune_db_logs(db)
        supervisor = Supervisor(
            db, stale_after_s=config.heartbeat_stale_after, interval_s=config.supervisor_interval
        )
        publisher = PublisherWorker(db, app.state.accounts)
        renderer = RenderWorker(db, config.paths, secrets=app.state.secrets)
        app.state.renderer = renderer
        rec_kw = {"opener": recorder_opener} if recorder_opener else {}
        recorder = RecorderWorker(db, config.paths, app.state.twitch, **rec_kw)
        editor = EditorWorker(db, config.paths, app.state.twitch, app.state.secrets, llm_http=llm_http)
        app.state.recorder, app.state.editor = recorder, editor
        app.state.supervisor = supervisor
        app.state.publisher = publisher
        telegram = TelegramWorker(db, config.paths, app.state.secrets, is_live=lambda sid: sid in recorder.sessions,
                                  wake_publisher=publisher.wake, transport=telegram_transport)
        app.state.telegram = telegram
        if start_workers:
            telegram.start()
            supervisor.start()
            publisher.start()
            renderer.start()
            recorder.start()
            editor.start()
        log.info("Clip Farm backend %s запущен, данные: %s", __version__, config.paths.root)
        try:
            yield
        finally:
            if start_workers:
                await telegram.stop()
                await publisher.stop()
                await renderer.stop()
                await recorder.stop()
                await editor.stop()
                await supervisor.stop()
            await app.state.music_http.aclose()
            log.info("Backend остановлен")
            logging.getLogger("clipfarm").removeHandler(db_log)
            db_log.close()
            db.dispose()

    app = FastAPI(title="Clip Farm", version=__version__, lifespan=lifespan)
    app.state.config = config
    app.state.db = db
    app.state.db_log = db_log
    app.state.secrets = secrets or SecretStore(fallback_file=config.paths.root / "secrets.json")
    app.state.accounts = AccountService(config, app.state.secrets, http_factory=http_factory)
    app.state.music_http = httpx.AsyncClient(
        transport=music_transport, timeout=httpx.Timeout(20, read=60), follow_redirects=False,
        limits=httpx.Limits(max_connections=20),
    )
    app.state.music_media_origins = set()
    app.state.twitch = TwitchService(app.state.secrets, http_factory=http_factory)

    valid_tokens = [t for t in (config.token, session_token(config)) if t]
    public = {"/api/auth/status", "/api/auth/login"}

    @app.middleware("http")
    async def token_auth(request: Request, call_next):
        # Локально: любой сайт в браузере может стучаться на 127.0.0.1 — требуем общий секрет от Tauri.
        # На сервере: вход по паролю, токен сессии выдаёт /api/auth/login.
        path = request.url.path
        if valid_tokens and request.method != "OPTIONS" and path.startswith("/api/") and path not in public:
            supplied = (request.headers.get(TOKEN_HEADER) or request.query_params.get("token") or "").encode()
            if not any(hmac.compare_digest(supplied, t.encode()) for t in valid_tokens):
                return JSONResponse({"detail": "unauthorized"}, status_code=401)
        return await call_next(request)

    @app.get("/api/auth/status")
    def auth_status():
        return {"password": bool(config.password), "server": bool(config.web_dir)}

    @app.post("/api/auth/login")
    async def auth_login(body: dict):
        import asyncio as _asyncio

        if not config.password:
            return {"token": None}
        if not hmac.compare_digest(str(body.get("password", "")).encode(), config.password.encode()):
            await _asyncio.sleep(1.5)  # замедляем перебор
            return JSONResponse({"detail": "Неверный пароль"}, status_code=401)
        return {"token": session_token(config)}

    # CORS добавляется последним → внешний слой, чтобы и 401 имели CORS-заголовки.
    app.add_middleware(
        CORSMiddleware,
        allow_origins=TAURI_ORIGINS + config.extra_cors_origins,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(router)
    app.include_router(oauth_router)
    if config.web_dir and (config.web_dir / "index.html").is_file():
        from fastapi.staticfiles import StaticFiles

        app.mount("/", StaticFiles(directory=config.web_dir, html=True), name="web")
    return app
