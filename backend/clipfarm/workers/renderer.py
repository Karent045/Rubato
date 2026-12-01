"""Очередь монтажа: по одному ролику за раз (ffmpeg и так грузит все ядра/видеокарту).
Состояние в БД: после перезапуска незавершённый рендер начинается заново."""

from __future__ import annotations

import asyncio
import logging
import os
import shutil
import tempfile
from datetime import timedelta
from pathlib import Path

from sqlalchemy import func, select, update

from ..config import Paths
from ..db import Database, utcnow
from ..models import Clip, ClipStatus
from ..render.pipeline import build, run
from ..services import media
from ..services.publishing import sync_clip_status
from ..services.studio import RenderPrepError, build_spec

log = logging.getLogger("clipfarm.render")


class RenderWorker:
    def __init__(self, db: Database, paths: Paths, *, interval_s: float = 2.0, secrets=None) -> None:
        self.db = db
        self.secrets = secrets
        self.paths = paths
        self.interval_s = interval_s
        self._stop = asyncio.Event()
        self._task: asyncio.Task | None = None
        self._cancel_ids: set[int] = set()
        self.busy: int | None = None

    def recover(self) -> int:
        with self.db.session() as s:
            r = s.execute(update(Clip).where(Clip.render_status == "rendering").values(render_status="queued", render_progress=0))
            return r.rowcount or 0

    def start(self) -> None:
        if n := self.recover():
            log.warning("Возвращено в очередь монтажа: %d", n)
        self._stop.clear()
        self._task = asyncio.create_task(self._loop(), name="renderer")

    async def stop(self) -> None:
        self._stop.set()
        if self.busy is not None:
            self._cancel_ids.add(self.busy)
        if self._task:
            await self._task

    def cancel(self, clip_id: int) -> None:
        self._cancel_ids.add(clip_id)

    async def _loop(self) -> None:
        while not self._stop.is_set():
            try:
                cid = await asyncio.to_thread(self._next)
                if cid is not None:
                    self.busy = cid
                    try:
                        await asyncio.to_thread(self.render_one, cid)
                    finally:
                        self.busy = None
                    continue
            except Exception:
                log.exception("Ошибка очереди монтажа")
            try:
                await asyncio.wait_for(self._stop.wait(), timeout=self.interval_s)
            except asyncio.TimeoutError:
                pass

    def _next(self) -> int | None:
        with self.db.session() as s:
            queued = list(s.execute(select(Clip.id, Clip.streamer_id).where(Clip.render_status == "queued")
                                    .order_by(Clip.updated_at).limit(300)).all())
            if not queued:
                return None
            # по кругу между стримерами (как и анализ)
            sids = {sid for _, sid in queued}
            last = dict(s.execute(select(Clip.streamer_id, func.max(Clip.rendered_at))
                                  .where(Clip.streamer_id.in_(sids)).group_by(Clip.streamer_id)).all())
            epoch = utcnow() - timedelta(days=3650)
            pick = min(sids, key=lambda k: last.get(k) or epoch)
            return next(cid for cid, sid in queued if sid == pick)

    def render_one(self, clip_id: int) -> None:
        self._cancel_ids.discard(clip_id)
        with self.db.session() as s:
            clip = s.get(Clip, clip_id)
            if clip is None or clip.render_status != "queued":
                return
            clip.render_status, clip.render_progress, clip.render_error = "rendering", 0, None
            s.commit()
            sid, title = clip.streamer_id, clip.title or f"#{clip.id}"
            work = Path(tempfile.mkdtemp(prefix="cf_render_"))
            try:
                ff = media.find_tool("ffmpeg", self.paths)
                if not ff:
                    raise RenderPrepError("Не найден ffmpeg — установите его или положите в папку tools")
                spec = build_spec(s, clip, self.paths, work, secrets=self.secrets)
                s.commit()
                src = spec.source
                out_dir = src.parent
                final = out_dir / f"{src.stem.removesuffix('_src')}_cf.mp4"
                tmp = work / "out.mp4"
                args = build(spec, tmp, work, ff)
                last = [0.0]

                def progress(p: float) -> None:
                    if p - last[0] >= 0.03:
                        last[0] = p
                        s.execute(update(Clip).where(Clip.id == clip_id).values(render_progress=round(p, 3)))
                        s.commit()

                run(args, spec.duration, progress, should_stop=lambda: clip_id in self._cancel_ids)
                part = final.with_suffix(".part")
                shutil.copyfile(tmp, part)  # временная папка может быть на другом диске
                os.replace(part, final)  # атомарно, в т.ч. поверх прошлого монтажа (Windows)
                s.refresh(clip)
                if not clip.source_path:
                    clip.source_path = str(src)
                clip.file_path = str(final)
                thumb = final.with_suffix(".jpg")
                if media.make_thumbnail(final, thumb, self.paths, at_s=min(1.5, spec.duration / 3)):
                    clip.thumbnail_path = str(thumb)
                p = media.probe(final, self.paths)
                clip.duration_s, clip.width, clip.height = p.duration_s, p.width, p.height
                clip.size_bytes = final.stat().st_size
                clip.render_status, clip.render_progress, clip.rendered_at = "done", 1, utcnow()
                clip.render_notes = spec.notes
                if clip.status in (ClipStatus.CANDIDATE, ClipStatus.ERROR):
                    clip.status = ClipStatus.RENDERED
                    clip.error = None
                sync_clip_status(clip)
                log.info("Смонтирован ролик «%s»%s", title, (" — " + "; ".join(spec.notes)) if spec.notes else "",
                         extra={"streamer_id": sid, "event": "render_done", "ref": clip_id})
            except Exception as e:
                s.rollback()
                clip = s.get(Clip, clip_id)
                if clip:
                    clip.render_status, clip.render_error = "error", str(e)[:2000]
                log.error("Не удалось смонтировать «%s»: %s", title, e, extra={"streamer_id": sid, "event": "render_failed", "ref": clip_id})
            finally:
                shutil.rmtree(work, ignore_errors=True)
