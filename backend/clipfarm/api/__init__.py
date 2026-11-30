from fastapi import APIRouter

from . import (
    accounts,
    clips,
    extras,
    logs,
    music,
    publications,
    recordings,
    settings,
    streamers,
    studio,
    system,
)

router = APIRouter(prefix="/api")
for _m in (system, streamers, recordings, clips, studio, publications, accounts, settings, logs, music, extras):
    router.include_router(_m.router)

oauth_router = accounts.oauth_router
