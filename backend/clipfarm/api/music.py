"""Музыка: интеграция с сервером Rubato (https://github.com/Karent045/Rubato).

Clip Farm работает как прокси между своим окном и сервером Rubato:
- сервер Rubato пускает браузерные запросы только со своих доменов (CORS) — прокси это снимает;
- токен Rubato хранится в Диспетчере учётных данных и не попадает во фронтенд;
- аудио отдаётся с того же адреса, что и API Clip Farm, поэтому работают перемотка (Range)
  и визуализатор (Web Audio требует CORS-заголовков у медиа).

Вход — тот же, что у десктоп-приложения Rubato: POST /api/auth/request → пользователь
подтверждает вход в боте (t.me/<бот>?start=dl_<code>) → GET /api/auth/request/<code> отдаёт токен.
"""

from __future__ import annotations

import logging
import re
from typing import Annotated, Any
from urllib.parse import quote, urlsplit

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import JSONResponse, Response, StreamingResponse
from sqlalchemy.orm import Session
from starlette.background import BackgroundTask

from ..secrets import SecretStore
from ..services import settings_store
from .deps import get_secrets, get_session

router = APIRouter(tags=["music"])
log = logging.getLogger("clipfarm.music")

TOKEN_KEY = "rubato_token"
# Разрешённые разделы API Rubato (админка, загрузка, авторизация — не проксируются)
ALLOWED = re.compile(
    r"^(me|me/now-playing|home|config|moods|moods/[^/]+|library|favorites|history|plays|plays/\d+|playlists|"
    r"playlists/[^/]+|playlists/[^/]+/tracks|playlists/[^/]+/tracks/\d+|tracks/[^/]+|tracks/[^/]+/(favorite|library|lyrics)|"
    r"search|search/history|artists/[^/]+|radio|wave|wave/feedback|catalog|catalog/genres|stats)$"
)
MEDIA_PATH = re.compile(r"^/api/media/[ac]/")
_CODE = re.compile(r"^[A-Za-z0-9_-]{16,40}$")

SessionDep = Annotated[Session, Depends(get_session)]
SecretsDep = Annotated[SecretStore, Depends(get_secrets)]


def server_url(s: Session) -> str:
    return settings_store.load_settings(s).rubato_url.rstrip("/")


def _http(request: Request) -> httpx.AsyncClient:
    return request.app.state.music_http


def _err(r: httpx.Response) -> HTTPException:
    try:
        body = r.json()
        msg = body.get("message") or body.get("error") or f"Ошибка Rubato {r.status_code}"
    except ValueError:
        msg = f"Сервер Rubato ответил {r.status_code}"
    if r.status_code == 401:
        return HTTPException(401, {"code": "rubato_auth", "message": "Вход в Rubato истёк — войдите заново"})
    return HTTPException(r.status_code if 400 <= r.status_code < 600 else 502, msg)


async def _call(request: Request, s: Session, secrets: SecretStore, method: str, path: str, *,
                params: Any = None, body: bytes | None = None, auth: bool = True) -> httpx.Response:
    headers = {"accept": "application/json", "user-agent": "ClipFarm RubatoDesktop/1"}
    if body is not None:
        headers["content-type"] = "application/json"
    if auth:
        tok = secrets.get(TOKEN_KEY)
        if not tok:
            raise HTTPException(401, {"code": "rubato_auth", "message": "Войдите в Rubato"})
        headers["authorization"] = f"Bearer {tok}"
    try:
        return await _http(request).request(method, f"{server_url(s)}{path}", params=params, content=body,
                                            headers=headers)
    except httpx.HTTPError as e:
        raise HTTPException(502, f"Сервер Rubato недоступен: {e.__class__.__name__}. "
                                 "Бесплатный сервер может «просыпаться» до минуты — попробуйте ещё раз.") from None


def rewrite_media(obj: Any, origins: set[str]) -> Any:
    """Подписанные ссылки Rubato на медиа → ссылки на прокси Clip Farm."""
    if isinstance(obj, str):
        if obj.startswith("http") and "/api/media/" in obj:
            u = urlsplit(obj)
            if MEDIA_PATH.match(u.path):
                origins.add(f"{u.scheme}://{u.netloc}")
                return f"/api/music/media?u={quote(obj, safe='')}"
        return obj
    if isinstance(obj, list):
        return [rewrite_media(x, origins) for x in obj]
    if isinstance(obj, dict):
        return {k: rewrite_media(v, origins) for k, v in obj.items()}
    return obj


def _media_origins(request: Request) -> set[str]:
    return request.app.state.music_media_origins


# ---------- статус и вход ----------

@router.get("/music/status")
async def status(request: Request, s: SessionDep, secrets: SecretsDep):
    url = server_url(s)
    if not secrets.get(TOKEN_KEY):
        return {"server_url": url, "connected": False, "user": None}
    try:
        r = await _call(request, s, secrets, "GET", "/api/me")
    except HTTPException as e:
        return {"server_url": url, "connected": False, "user": None, "error": e.detail}
    if r.status_code == 401:
        secrets.delete(TOKEN_KEY)
        return {"server_url": url, "connected": False, "user": None, "error": "Вход истёк — войдите заново"}
    if r.status_code >= 400:
        return {"server_url": url, "connected": True, "user": None, "error": f"Rubato: {r.status_code}"}
    me = rewrite_media(r.json(), _media_origins(request))
    return {"server_url": url, "connected": True,
            "user": {"name": me.get("name"), "username": me.get("username"), "avatar_url": me.get("avatar_url"),
                     "counts": me.get("counts"), "prefs": me.get("prefs")}}


@router.post("/music/login")
async def login_start(request: Request, s: SessionDep, secrets: SecretsDep):
    r = await _call(request, s, secrets, "POST", "/api/auth/request", body=b"{}", auth=False)
    if r.status_code >= 400:
        raise _err(r)
    d = r.json()
    return {"code": d["code"], "check": d.get("check"), "bot_url": d["bot_url"], "expires_in": d.get("expires_in", 300)}


@router.get("/music/login/{code}")
async def login_poll(code: str, request: Request, s: SessionDep, secrets: SecretsDep):
    if not _CODE.match(code):
        raise HTTPException(422, "Некорректный код")
    r = await _call(request, s, secrets, "GET", f"/api/auth/request/{code}", auth=False)
    if r.status_code >= 400:
        raise _err(r)
    d = r.json()
    if d.get("pending"):
        return {"status": "pending"}
    if not d.get("token"):
        raise HTTPException(502, "Rubato не вернул токен")
    secrets.set(TOKEN_KEY, d["token"])
    log.info("Выполнен вход в Rubato", extra={"event": "music_connected"})
    return {"status": "done"}


@router.post("/music/logout", status_code=204)
async def logout(secrets: SecretsDep):
    secrets.delete(TOKEN_KEY)


# ---------- прокси API ----------

@router.api_route("/music/api/{path:path}", methods=["GET", "POST", "PATCH", "PUT", "DELETE"])
async def proxy(path: str, request: Request, s: SessionDep, secrets: SecretsDep):
    if not ALLOWED.match(path):
        raise HTTPException(403, "Этот раздел Rubato недоступен из Clip Farm")
    params = [(k, v) for k, v in request.query_params.multi_items() if k != "token"]
    body = await request.body() if request.method in ("POST", "PATCH", "PUT") else None
    r = await _call(request, s, secrets, request.method, f"/api/{path}", params=params, body=body or None)
    if r.status_code == 401:
        raise _err(r)
    if "json" not in r.headers.get("content-type", ""):
        return Response(r.content, status_code=r.status_code, media_type=r.headers.get("content-type"))
    data = rewrite_media(r.json(), _media_origins(request))
    return JSONResponse(data, status_code=r.status_code)


# ---------- медиа (аудио и обложки) ----------

@router.get("/music/media")
async def media(request: Request, s: SessionDep, u: Annotated[str, Query(max_length=4096)]):
    parts = urlsplit(u)
    origin = f"{parts.scheme}://{parts.netloc}"
    allowed = _media_origins(request) | {server_url(s)}
    if parts.scheme not in ("http", "https") or origin not in allowed or not MEDIA_PATH.match(parts.path):
        raise HTTPException(403, "Недопустимая ссылка")
    headers = {"user-agent": "ClipFarm RubatoDesktop/1"}
    if rng := request.headers.get("range"):
        headers["range"] = rng
    client = _http(request)
    try:
        req = client.build_request("GET", u, headers=headers)
        upstream = await client.send(req, stream=True, follow_redirects=True)  # S3_DIRECT_AUDIO → presigned редирект
    except httpx.HTTPError as e:
        raise HTTPException(502, f"Rubato недоступен: {e.__class__.__name__}") from None
    if upstream.status_code >= 400:
        await upstream.aclose()
        msg = "Ссылка устарела" if upstream.status_code == 403 else f"Rubato: {upstream.status_code}"
        return JSONResponse({"detail": msg}, status_code=upstream.status_code)
    out = {k: upstream.headers[k] for k in ("content-type", "content-length", "content-range", "accept-ranges")
           if k in upstream.headers}
    out["cache-control"] = "private, max-age=3600"
    return StreamingResponse(upstream.aiter_raw(), status_code=upstream.status_code, headers=out,
                             background=BackgroundTask(upstream.aclose))

