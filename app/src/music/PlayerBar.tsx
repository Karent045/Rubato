import {
  Loader2,
  ListMusic,
  MicVocal,
  Moon,
  Pause,
  Play,
  Radio,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume1,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "../components/ui";
import { useRb } from "./api";
import { engine } from "./engine";
import { usePlayer } from "./player";
import type { LyricLine, Track } from "./types";
import { Cover, LikeButton, fmtMs } from "./ui";

/** Спектр в реальном времени (Web Audio). */
function Visualizer({ className }: { className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const playing = usePlayer((s) => s.playing);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const g = c.getContext("2d")!;
    let raf = 0;
    const data = new Uint8Array(64);
    const draw = () => {
      const w = (c.width = c.clientWidth * devicePixelRatio);
      const h = (c.height = c.clientHeight * devicePixelRatio);
      g.clearRect(0, 0, w, h);
      const an = engine.analyser;
      const bars = 24;
      if (an) an.getByteFrequencyData(data);
      const bw = w / bars;
      for (let i = 0; i < bars; i++) {
        const v = an && playing ? data[Math.floor(i * 1.6) + 1] / 255 : 0.06;
        const bh = Math.max(2 * devicePixelRatio, v * h);
        const grad = g.createLinearGradient(0, h, 0, 0);
        grad.addColorStop(0, "#8b5cf6");
        grad.addColorStop(1, "#f472b6");
        g.fillStyle = grad;
        g.fillRect(i * bw + bw * 0.2, h - bh, bw * 0.6, bh);
      }
      raf = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [playing]);
  return <canvas ref={ref} className={className} />;
}

/** Перемотка по «волне» трека (пики приходят с сервера Rubato). */
function Seekbar({ track }: { track: Track }) {
  const position = usePlayer((s) => s.position);
  const duration = usePlayer((s) => s.duration) || track.duration_ms;
  const [hover, setHover] = useState<number | null>(null);
  const peaks = useMemo(() => {
    const p = track.peaks?.length ? track.peaks : Array.from({ length: 120 }, (_, i) => 0.35 + 0.25 * Math.abs(Math.sin(i * 0.37)));
    const n = 90;
    return Array.from({ length: n }, (_, i) => p[Math.floor((i / n) * p.length)] ?? 0.3);
  }, [track.id, track.peaks]);
  const k = duration ? Math.min(1, position / duration) : 0;
  const at = (e: React.MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
  };
  return (
    <div className="flex w-full items-center gap-3 text-[11px] tabular-nums text-muted">
      <span className="w-10 text-right">{fmtMs(position)}</span>
      <div
        className="relative flex h-8 flex-1 cursor-pointer items-center gap-[2px]"
        onMouseMove={(e) => setHover(at(e))}
        onMouseLeave={() => setHover(null)}
        onClick={(e) => usePlayer.getState().seek(at(e) * duration)}
      >
        {peaks.map((v, i) => {
          const f = i / peaks.length;
          return (
            <span
              key={i}
              className={cn("flex-1 rounded-full transition-colors", f <= k ? "bg-accent-2" : hover !== null && f <= hover ? "bg-slate-400" : "bg-line")}
              style={{ height: `${Math.max(12, Math.min(1, v) * 100)}%` }}
            />
          );
        })}
        {hover !== null && (
          <span className="pointer-events-none absolute -top-5 -translate-x-1/2 rounded bg-panel-2 px-1.5 py-0.5 text-white" style={{ left: `${hover * 100}%` }}>
            {fmtMs(hover * duration)}
          </span>
        )}
      </div>
      <span className="w-10">{fmtMs(duration)}</span>
    </div>
  );
}

function QueuePanel() {
  const { queue, index, context, radioLoading } = usePlayer();
  const st = usePlayer.getState();
  const listRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<number | null>(null);
  useEffect(() => {
    listRef.current?.querySelector("[data-current]")?.scrollIntoView({ block: "center" });
  }, []);
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <div>
          <div className="font-semibold">Очередь</div>
          <div className="text-xs text-muted">{context?.title ?? "Сейчас играет"} · {queue.length} треков</div>
        </div>
        <button className="text-xs text-muted hover:text-white" onClick={() => st.clearUpcoming()}>
          Очистить следующие
        </button>
      </div>
      <div ref={listRef} className="flex-1 overflow-y-auto p-2">
        {queue.map((t, i) => (
          <div
            key={`${t.id}-${i}`}
            data-current={i === index ? "" : undefined}
            draggable={i !== index}
            onDragStart={() => setDrag(i)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => {
              if (drag !== null && drag !== i) st.move(drag, i);
              setDrag(null);
            }}
            onDoubleClick={() => st.jumpTo(i)}
            className={cn(
              "group flex cursor-default items-center gap-3 rounded-xl px-2 py-1.5",
              i === index ? "bg-accent/15" : i < index ? "opacity-45 hover:bg-panel-2" : "hover:bg-panel-2",
            )}
          >
            <Cover url={t.cover_url} size={36} />
            <div className="min-w-0 flex-1">
              <div className={cn("truncate text-sm", i === index && "font-medium text-accent-2")}>{t.title}</div>
              <div className="truncate text-xs text-muted">{t.artist}</div>
            </div>
            {i !== index && (
              <button className="hidden text-muted hover:text-white group-hover:block" onClick={() => st.removeAt(i)} title="Убрать">
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        ))}
        {radioLoading && (
          <div className="flex items-center gap-2 p-3 text-xs text-muted">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Подбираем похожие…
          </div>
        )}
      </div>
    </div>
  );
}

function LyricsPanel({ track }: { track: Track }) {
  const { data, isLoading } = useRb<{ plain: string | null; synced: LyricLine[] | null }>(`/api/tracks/${track.id}/lyrics`);
  const position = usePlayer((s) => s.position);
  const box = useRef<HTMLDivElement>(null);
  const lines = data?.synced ?? null;
  let active = -1;
  if (lines) for (let i = 0; i < lines.length; i++) if (lines[i].t <= position + 150) active = i;
  useEffect(() => {
    box.current?.querySelector(`[data-l="${active}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [active]);
  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-line px-4 py-3">
        <div className="font-semibold">Текст</div>
        <div className="truncate text-xs text-muted">
          {track.title} — {track.artist}
        </div>
      </div>
      <div ref={box} className="flex-1 overflow-y-auto px-5 py-6">
        {isLoading ? (
          <Loader2 className="h-5 w-5 animate-spin text-muted" />
        ) : lines?.length ? (
          <div className="space-y-3">
            {lines.map((l, i) => (
              <button
                key={i}
                data-l={i}
                onClick={() => usePlayer.getState().seek(l.t)}
                className={cn(
                  "block text-left text-lg font-semibold leading-snug transition",
                  i === active ? "scale-[1.02] text-white" : i < active ? "text-slate-500" : "text-slate-400 hover:text-slate-200",
                )}
              >
                {l.text || "♪"}
              </button>
            ))}
          </div>
        ) : data?.plain ? (
          <pre className="whitespace-pre-wrap font-sans text-base leading-relaxed text-slate-200 select-text">{data.plain}</pre>
        ) : (
          <p className="text-sm text-muted">Для этого трека нет текста. Добавить его можно в Rubato.</p>
        )}
      </div>
    </div>
  );
}

const SLEEP = [
  [15, "15 мин"],
  [30, "30 мин"],
  [60, "1 час"],
  ["track", "До конца трека"],
] as const;

function SleepMenu() {
  const { sleepAt, sleepEndOfTrack, setSleep } = usePlayer();
  const [open, setOpen] = useState(false);
  const on = !!sleepAt || sleepEndOfTrack;
  const left = sleepAt ? Math.max(0, Math.round((sleepAt - Date.now()) / 60000)) : null;
  return (
    <div className="relative">
      <button
        className={cn("rounded-lg p-2 transition hover:bg-panel-2", on ? "text-accent-2" : "text-muted hover:text-white")}
        onClick={() => setOpen(!open)}
        title={on ? (left !== null ? `Сон через ${left} мин` : "Сон после трека") : "Таймер сна"}
      >
        <Moon className="h-4 w-4" />
      </button>
      {open && (
        <div className="absolute bottom-full right-0 mb-2 w-44 rounded-xl border border-line bg-panel-2 p-1 shadow-2xl" onMouseLeave={() => setOpen(false)}>
          {SLEEP.map(([v, l]) => (
            <button key={l} className="block w-full rounded-lg px-3 py-1.5 text-left text-sm hover:bg-line" onClick={() => (setSleep(v), setOpen(false))}>
              {l}
            </button>
          ))}
          {on && (
            <button className="block w-full rounded-lg px-3 py-1.5 text-left text-sm text-red-300 hover:bg-line" onClick={() => (setSleep(null), setOpen(false))}>
              Выключить
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function CrossfadeMenu() {
  const { crossfade, setCrossfade } = usePlayer();
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button
        onClick={() => setOpen(!open)}
        title="Кроссфейд: плавный переход между треками"
        className={cn("rounded-lg px-2 py-1.5 text-[11px] font-semibold transition hover:bg-panel-2", crossfade ? "text-accent-2" : "text-muted hover:text-white")}
      >
        {crossfade ? `${crossfade}с` : "CF"}
      </button>
      {open && (
        <div className="absolute bottom-full right-0 mb-2 w-52 rounded-xl border border-line bg-panel-2 p-3 shadow-2xl" onMouseLeave={() => setOpen(false)}>
          <div className="mb-2 flex justify-between text-xs">
            <span>Кроссфейд</span>
            <span className="text-muted">{crossfade ? `${crossfade} с` : "выкл"}</span>
          </div>
          <input type="range" min={0} max={12} value={crossfade} onChange={(e) => setCrossfade(Number(e.target.value))} className="w-full accent-[#8b5cf6]" />
        </div>
      )}
    </div>
  );
}

export function PlayerBar() {
  const track = usePlayer((s) => s.queue[s.index] ?? null);
  const { playing, buffering, shuffle, repeat, radio, volume, muted, panel, error, context } = usePlayer();
  const st = usePlayer.getState();

  useEffect(() => engine.init(), []);

  // Пробел — пауза/плей, Ctrl+←/→ — трек назад/вперёд (если фокус не в поле ввода)
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) || el.isContentEditable) return;
      if (usePlayer.getState().index < 0) return;
      if (e.code === "Space") {
        e.preventDefault();
        usePlayer.getState().toggle();
      } else if (e.ctrlKey && e.code === "ArrowRight") usePlayer.getState().next();
      else if (e.ctrlKey && e.code === "ArrowLeft") usePlayer.getState().prev();
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  if (!track) return null;
  const VolIcon = muted || volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2;
  const btn = "rounded-lg p-2 text-muted transition hover:bg-panel-2 hover:text-white";

  return (
    <>
      {panel && (
        <aside className="fixed bottom-[84px] right-3 top-[64px] z-30 w-96 overflow-hidden rounded-2xl border border-line bg-panel/95 shadow-2xl backdrop-blur">
          {panel === "queue" ? <QueuePanel /> : <LyricsPanel track={track} />}
        </aside>
      )}
      <div className="relative z-30 grid h-[80px] shrink-0 grid-cols-[minmax(0,1fr)_minmax(340px,1.6fr)_auto] items-center gap-4 border-t border-line bg-panel/95 px-4 backdrop-blur">
        <div className="flex min-w-0 items-center gap-3">
          <div className="relative">
            <Cover url={track.cover_url} size={52} rounded="rounded-xl" />
            {buffering && playing && (
              <span className="absolute inset-0 flex items-center justify-center rounded-xl bg-black/50">
                <Loader2 className="h-5 w-5 animate-spin" />
              </span>
            )}
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold">{track.title}</div>
            <div className="truncate text-xs text-muted">
              {track.artist}
              {context?.title ? <span className="text-slate-600"> · {context.title}</span> : null}
            </div>
            {error && <div className="truncate text-[11px] text-red-300">{error}</div>}
          </div>
          <LikeButton track={track} />
          <Visualizer className="hidden h-7 w-16 shrink-0 lg:block" />
        </div>

        <div className="flex min-w-0 flex-col items-center gap-0.5">
          <div className="flex items-center gap-1">
            <button className={cn(btn, shuffle && "text-accent-2")} onClick={() => st.toggleShuffle()} title="Перемешать (умный shuffle)">
              <Shuffle className="h-4 w-4" />
            </button>
            <button className={btn} onClick={() => st.prev()} title="Назад (Ctrl+←)">
              <SkipBack className="h-5 w-5 fill-current" />
            </button>
            <button
              className="mx-1 flex h-10 w-10 items-center justify-center rounded-full bg-white text-black transition hover:scale-105"
              onClick={() => st.toggle()}
              title="Пауза/плей (пробел)"
            >
              {playing ? <Pause className="h-5 w-5 fill-current" /> : <Play className="ml-0.5 h-5 w-5 fill-current" />}
            </button>
            <button className={btn} onClick={() => st.next()} title="Дальше (Ctrl+→)">
              <SkipForward className="h-5 w-5 fill-current" />
            </button>
            <button className={cn(btn, repeat !== "off" && "text-accent-2")} onClick={() => st.cycleRepeat()} title={repeat === "one" ? "Повтор трека" : repeat === "all" ? "Повтор очереди" : "Без повтора"}>
              {repeat === "one" ? <Repeat1 className="h-4 w-4" /> : <Repeat className="h-4 w-4" />}
            </button>
          </div>
          <Seekbar track={track} />
        </div>

        <div className="flex items-center justify-end gap-1">
          <button className={cn(btn, radio && "text-accent-2")} onClick={() => st.setRadio(!radio)} title="Радио: после очереди играть похожие треки">
            <Radio className="h-4 w-4" />
          </button>
          <CrossfadeMenu />
          <SleepMenu />
          <button className={cn(btn, panel === "lyrics" && "text-accent-2")} onClick={() => st.setPanel(panel === "lyrics" ? null : "lyrics")} title="Текст песни">
            <MicVocal className="h-4 w-4" />
          </button>
          <button className={cn(btn, panel === "queue" && "text-accent-2")} onClick={() => st.setPanel(panel === "queue" ? null : "queue")} title="Очередь">
            <ListMusic className="h-4 w-4" />
          </button>
          <button className={btn} onClick={() => st.toggleMute()} title="Звук">
            <VolIcon className="h-4 w-4" />
          </button>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={muted ? 0 : volume}
            onChange={(e) => st.setVolume(Number(e.target.value))}
            className="w-20 accent-[#8b5cf6]"
            aria-label="Громкость"
          />
          <button className={btn} onClick={() => st.stop()} title="Закрыть плеер">
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    </>
  );
}
