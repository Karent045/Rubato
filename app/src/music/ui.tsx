import { useQueryClient } from "@tanstack/react-query";
import { Heart, ListEnd, ListPlus, Music2, Pause, Play } from "lucide-react";
import { useState } from "react";
import { cn } from "../components/ui";
import { errText, useToast } from "../lib/toast";
import { rb } from "./api";
import { isPlayable, usePlayer, type PlayContext } from "./player";
import type { Track } from "./types";

export const fmtMs = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

export function Cover({ url, size = 44, className, rounded = "rounded-lg" }: { url: string | null; size?: number; className?: string; rounded?: string }) {
  const [broken, setBroken] = useState(false);
  return (
    <div style={{ width: size, height: size }} className={cn("shrink-0 overflow-hidden bg-panel-2", rounded, className)}>
      {url && !broken ? (
        <img src={url} alt="" className="h-full w-full object-cover" loading="lazy" onError={() => setBroken(true)} />
      ) : (
        <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-accent/40 to-fuchsia-500/20">
          <Music2 className="h-1/2 w-1/2 text-white/70" />
        </div>
      )}
    </div>
  );
}

export function LikeButton({ track, className }: { track: Track; className?: string }) {
  const [fav, setFav] = useState(track.is_favorite);
  const qc = useQueryClient();
  const toast = useToast();
  return (
    <button
      title={fav ? "Убрать из избранного" : "В избранное"}
      className={cn("rounded-lg p-1.5 transition hover:bg-panel-2", fav ? "text-pink-400" : "text-muted hover:text-white", className)}
      onClick={async (e) => {
        e.stopPropagation();
        const next = !fav;
        setFav(next);
        try {
          await rb(`/api/tracks/${track.id}/favorite`, { method: next ? "POST" : "DELETE" });
          usePlayer.getState().patchTrack(track.id, { is_favorite: next });
          qc.invalidateQueries({ queryKey: ["rb", "/api/favorites"] });
        } catch (err) {
          setFav(!next);
          toast({ kind: "error", title: "Не получилось", text: errText(err) });
        }
      }}
    >
      <Heart className={cn("h-4 w-4", fav && "fill-current")} />
    </button>
  );
}

function Bars() {
  return (
    <span className="flex h-4 items-end gap-[2px]">
      {[0, 1, 2].map((i) => (
        <span key={i} className="w-[3px] animate-[eq_0.9s_ease-in-out_infinite] rounded-sm bg-accent-2" style={{ animationDelay: `${i * 0.2}s` }} />
      ))}
    </span>
  );
}

export function TrackRow({ t, i, list, ctx }: { t: Track; i: number; list: Track[]; ctx: PlayContext }) {
  const cur = usePlayer((s) => s.queue[s.index]?.id);
  const playing = usePlayer((s) => s.playing);
  const active = cur === t.id;
  const ok = isPlayable(t);
  const toast = useToast();
  return (
    <div
      onDoubleClick={() => ok && usePlayer.getState().playTracks(list, i, ctx)}
      className={cn(
        "group flex items-center gap-3 rounded-xl px-2 py-1.5 transition",
        active ? "bg-accent/10" : "hover:bg-panel-2/70",
        !ok && "opacity-50",
      )}
    >
      <div className="w-7 text-center text-sm tabular-nums text-muted">
        {active && playing ? (
          <span className="inline-flex group-hover:hidden">
            <Bars />
          </span>
        ) : (
          <span className="group-hover:hidden">{i + 1}</span>
        )}
        <button
          disabled={!ok}
          className="hidden text-white group-hover:inline"
          onClick={() => (active ? usePlayer.getState().toggle() : usePlayer.getState().playTracks(list, i, ctx))}
        >
          {active && playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 fill-current" />}
        </button>
      </div>
      <Cover url={t.cover_url} size={40} />
      <div className="min-w-0 flex-1">
        <div className={cn("truncate text-sm font-medium", active && "text-accent-2")}>{t.title}</div>
        <div className="truncate text-xs text-muted">
          {t.artist}
          {t.status === "processing" && " · обрабатывается"}
          {t.kind === "embed" && " · только в Rubato"}
        </div>
      </div>
      <div className="flex items-center opacity-0 transition group-hover:opacity-100">
        <button
          title="Играть следующим"
          disabled={!ok}
          className="rounded-lg p-1.5 text-muted hover:bg-panel-2 hover:text-white"
          onClick={() => {
            usePlayer.getState().playNext(t);
            toast({ kind: "info", title: "Сыграет следующим", text: t.title });
          }}
        >
          <ListPlus className="h-4 w-4" />
        </button>
        <button
          title="В конец очереди"
          disabled={!ok}
          className="rounded-lg p-1.5 text-muted hover:bg-panel-2 hover:text-white"
          onClick={() => {
            usePlayer.getState().addToQueue([t]);
            toast({ kind: "info", title: "Добавлено в очередь", text: t.title });
          }}
        >
          <ListEnd className="h-4 w-4" />
        </button>
      </div>
      <LikeButton track={t} />
      <div className="w-12 text-right text-xs tabular-nums text-muted">{fmtMs(t.duration_ms)}</div>
    </div>
  );
}

export function TrackList({ tracks, ctx, empty }: { tracks: Track[]; ctx: PlayContext; empty?: string }) {
  if (!tracks.length) return <p className="py-8 text-center text-sm text-muted">{empty ?? "Пусто"}</p>;
  return (
    <div className="space-y-0.5">
      {tracks.map((t, i) => (
        <TrackRow key={`${t.id}-${i}`} t={t} i={i} list={tracks} ctx={ctx} />
      ))}
    </div>
  );
}

/** Горизонтальная полка карточек-треков на главной. */
export function Shelf({ title, tracks, ctx }: { title: string; tracks: Track[] | undefined; ctx: PlayContext }) {
  const cur = usePlayer((s) => s.queue[s.index]?.id);
  if (!tracks?.length) return null;
  return (
    <section className="space-y-3">
      <h3 className="text-lg font-semibold">{title}</h3>
      <div className="flex gap-4 overflow-x-auto pb-2">
        {tracks.slice(0, 14).map((t, i) => (
          <button
            key={t.id}
            onClick={() => usePlayer.getState().playTracks(tracks, i, ctx)}
            className="group w-36 shrink-0 space-y-2 text-left"
            disabled={!isPlayable(t)}
          >
            <div className="relative">
              <Cover url={t.cover_url} size={144} rounded="rounded-2xl" className={cn("ring-1 ring-line transition group-hover:ring-accent", cur === t.id && "ring-2 ring-accent")} />
              <span className="absolute bottom-2 right-2 flex h-10 w-10 translate-y-1 items-center justify-center rounded-full bg-accent opacity-0 shadow-lg transition group-hover:translate-y-0 group-hover:opacity-100">
                <Play className="h-5 w-5 fill-white text-white" />
              </span>
            </div>
            <div className="truncate text-sm font-medium">{t.title}</div>
            <div className="truncate text-xs text-muted">{t.artist}</div>
          </button>
        ))}
      </div>
    </section>
  );
}
