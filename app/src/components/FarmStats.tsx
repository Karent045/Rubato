import { useQuery } from "@tanstack/react-query";
import { Activity, Crosshair, Flame, Film, Play, Radio, Send, Trophy } from "lucide-react";
import { useState } from "react";
import { api, mediaUrl } from "../lib/api";
import { duration, relativeTime } from "../lib/format";
import type { FarmStats as Stats } from "../lib/types";
import { Card, cn } from "./ui";

// Категориальные цвета проверены валидатором (тёмная тема, фон #151821): ΔE CVD ≥ 12.8, контраст ≥ 3:1.
const SERIES = [
  { key: "clips", label: "Нарезано", color: "#9887ef" },
  { key: "published", label: "Опубликовано", color: "#00a888" },
  { key: "markers", label: "Отметки", color: "#e76624" },
] as const;

const CAT_LABEL: Record<string, string> = {
  laugh: "😂 Смех",
  hype: "🔥 Хайп",
  shock: "😱 Шок",
  marker: "📍 По отметке",
  other: "✨ Прочее",
};

const FEED_ICON: Record<string, JSX.Element> = {
  stream_live: <Radio className="h-3.5 w-3.5 text-red-400" />,
  moments_found: <Flame className="h-3.5 w-3.5 text-orange-300" />,
  render_done: <Film className="h-3.5 w-3.5 text-violet-300" />,
  publish_ok: <Send className="h-3.5 w-3.5 text-emerald-300" />,
  marker: <Crosshair className="h-3.5 w-3.5 text-orange-300" />,
};

export function useFarmStats(days: number) {
  return useQuery({ queryKey: ["stats", days], queryFn: () => api.stats(days), refetchInterval: 20000 });
}

function ActivityChart({ s }: { s: Stats }) {
  const [hover, setHover] = useState<number | null>(null);
  const n = s.days.length;
  const W = 640;
  const H = 170;
  const pad = { l: 26, r: 6, t: 8, b: 22 };
  const max = Math.max(1, ...s.clips, ...s.published, ...s.markers);
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1];
  const slot = (W - pad.l - pad.r) / n;
  const bw = Math.max(2, Math.min(10, (slot - 8) / 3 - 2));
  const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - v / top);
  const fmt = (d: string) => new Date(d + "T12:00").toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
  return (
    <div className="relative">
      <div className="mb-2 flex flex-wrap gap-4 text-xs text-slate-300">
        {SERIES.map((x) => (
          <span key={x.key} className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: x.color }} />
            {x.label}
          </span>
        ))}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" onMouseLeave={() => setHover(null)} role="img" aria-label="Активность по дням">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="#262b3d" strokeWidth={1} />
            <text x={pad.l - 6} y={y(t) + 3} textAnchor="end" fontSize={9} fill="#8a91a8">
              {t}
            </text>
          </g>
        ))}
        {s.days.map((d, i) => {
          const cx = pad.l + slot * i + slot / 2;
          return (
            <g key={d}>
              {hover === i && <rect x={cx - slot / 2} y={pad.t} width={slot} height={H - pad.t - pad.b} fill="#ffffff08" />}
              {SERIES.map((x, k) => {
                const v = s[x.key][i];
                if (!v) return null;
                const bx = cx + (k - 1) * (bw + 2) - bw / 2;
                const by = y(v);
                const h = y(0) - by;
                const r = Math.min(4, bw / 2, h);
                return (
                  <path
                    key={x.key}
                    d={`M${bx},${y(0)} V${by + r} Q${bx},${by} ${bx + r},${by} H${bx + bw - r} Q${bx + bw},${by} ${bx + bw},${by + r} V${y(0)} Z`}
                    fill={x.color}
                  />
                );
              })}
              {(i % Math.ceil(n / 7) === 0 || i === n - 1) && (
                <text x={cx} y={H - 6} textAnchor="middle" fontSize={9} fill="#8a91a8">
                  {fmt(d)}
                </text>
              )}
              <rect x={cx - slot / 2} y={0} width={slot} height={H} fill="transparent" onMouseEnter={() => setHover(i)} />
            </g>
          );
        })}
        <line x1={pad.l} x2={W - pad.r} y1={y(0)} y2={y(0)} stroke="#3a4058" strokeWidth={1} />
      </svg>
      {hover !== null && (
        <div
          className="pointer-events-none absolute top-6 z-10 rounded-lg border border-line bg-panel-2 px-3 py-2 text-xs shadow-xl"
          style={{ left: `clamp(0px, calc(${((hover + 0.5) / n) * 100}% - 60px), calc(100% - 140px))` }}
        >
          <div className="mb-1 font-semibold">{fmt(s.days[hover])}</div>
          {SERIES.map((x) => (
            <div key={x.key} className="flex items-center gap-2 text-slate-300">
              <span className="h-2 w-2 rounded-sm" style={{ background: x.color }} />
              {x.label}: <b className="ml-auto tabular-nums text-slate-100">{s[x.key][hover]}</b>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function niceTicks(max: number): number[] {
  const step = max <= 4 ? 1 : max <= 10 ? 2 : max <= 25 ? 5 : max <= 50 ? 10 : Math.ceil(max / 5 / 10) * 10;
  const out = [];
  for (let v = 0; v <= max + step - 1 && out.length < 7; v += step) out.push(v);
  if (out[out.length - 1] < max) out.push(out[out.length - 1] + step);
  return out;
}

function Bars({ items }: { items: { label: string; value: number }[] }) {
  const max = Math.max(1, ...items.map((x) => x.value));
  if (!items.length) return <div className="py-6 text-center text-sm text-muted">Пока пусто</div>;
  return (
    <div className="space-y-2">
      {items.map((x) => (
        <div key={x.label} className="text-sm" title={`${x.label}: ${x.value}`}>
          <div className="mb-1 flex justify-between text-slate-300">
            <span className="truncate">{x.label}</span>
            <span className="tabular-nums text-slate-100">{x.value}</span>
          </div>
          <div className="h-2 rounded-full bg-bg">
            <div className="h-2 rounded-full" style={{ width: `${(x.value / max) * 100}%`, background: "#9887ef" }} />
          </div>
        </div>
      ))}
    </div>
  );
}

function TopClip({ c, rank, onOpen }: { c: Stats["top"][number]; rank: number; onOpen: () => void }) {
  const [hot, setHot] = useState(false);
  return (
    <button
      onClick={onOpen}
      onMouseEnter={() => setHot(true)}
      onMouseLeave={() => setHot(false)}
      className="group relative aspect-[9/16] overflow-hidden rounded-xl border border-line bg-bg text-left transition hover:-translate-y-0.5 hover:border-accent/60"
    >
      {c.has_thumb ? (
        <img src={mediaUrl(`/api/clips/${c.id}/thumbnail`, c.id)} alt="" className="h-full w-full object-cover" loading="lazy" />
      ) : (
        <div className="flex h-full items-center justify-center text-muted">
          <Film className="h-8 w-8" />
        </div>
      )}
      {hot && c.status !== "candidate" && (
        <video src={mediaUrl(`/api/clips/${c.id}/video`)} muted autoPlay loop playsInline className="absolute inset-0 h-full w-full object-cover" />
      )}
      <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/10 to-black/40" />
      <span
        className={cn(
          "absolute left-2 top-2 flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold",
          rank === 0 ? "bg-amber-400 text-black" : rank === 1 ? "bg-slate-300 text-black" : rank === 2 ? "bg-orange-700" : "bg-black/60",
        )}
      >
        {rank + 1}
      </span>
      <span className="absolute right-2 top-2 rounded-md bg-black/70 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums">
        {Math.round(c.score)}
      </span>
      {!hot && (
        <Play className="absolute left-1/2 top-1/2 h-8 w-8 -translate-x-1/2 -translate-y-1/2 text-white/70 opacity-0 transition group-hover:opacity-100" />
      )}
      <div className="absolute inset-x-0 bottom-0 p-2">
        <div className="line-clamp-2 text-xs font-semibold leading-tight">{c.title}</div>
        <div className="mt-0.5 text-[10px] text-slate-300">
          {c.streamer}
          {c.duration_s ? ` · ${duration(c.duration_s)}` : ""}
          {c.origin === "marker" ? " · 📍" : ""}
        </div>
      </div>
    </button>
  );
}

export function FarmStats({ onOpenStreamer }: { onOpenStreamer: (id: number) => void }) {
  const [days, setDays] = useState(14);
  const { data: s } = useFarmStats(days);
  if (!s) return null;
  const cats = Object.entries(s.categories)
    .map(([k, v]) => ({ label: CAT_LABEL[k] ?? k, value: v }))
    .sort((a, b) => b.value - a.value);
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <Activity className="h-5 w-5 text-accent-2" /> Пульс фермы
        </h2>
        <div className="flex rounded-lg border border-line bg-panel p-0.5 text-xs">
          {[7, 14, 30].map((d) => (
            <button
              key={d}
              onClick={() => setDays(d)}
              className={cn("rounded-md px-3 py-1", days === d ? "bg-accent text-white" : "text-muted hover:text-slate-200")}
            >
              {d} дн.
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <div className="mb-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Kpi label="роликов нарезано" value={s.totals.clips} />
            <Kpi label="опубликовано" value={s.totals.published} />
            <Kpi label="отметок «Клип сейчас!»" value={s.totals.markers} />
            <Kpi label="часов записано" value={s.totals.hours_recorded} />
          </div>
          <ActivityChart s={s} />
        </Card>
        <Card>
          <div className="mb-3 text-sm font-semibold text-slate-200">Что заходит зрителям</div>
          <Bars items={cats} />
          {s.streamers.length > 1 && (
            <>
              <div className="mb-3 mt-5 text-sm font-semibold text-slate-200">Самые «урожайные» стримеры</div>
              <Bars items={s.streamers.map((x) => ({ label: x.name, value: x.clips }))} />
            </>
          )}
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-200">
            <Trophy className="h-4 w-4 text-amber-300" /> Лучшие моменты · наведите, чтобы посмотреть
          </div>
          {s.top.length ? (
            <div className="grid grid-cols-3 gap-3 sm:grid-cols-6">
              {s.top.map((c, i) => (
                <TopClip key={c.id} c={c} rank={i} onOpen={() => onOpenStreamer(c.streamer_id)} />
              ))}
            </div>
          ) : (
            <div className="py-10 text-center text-sm text-muted">Как только появятся ролики — здесь будет топ.</div>
          )}
        </Card>
        <Card className="max-h-[420px] overflow-y-auto">
          <div className="mb-3 text-sm font-semibold text-slate-200">Лента событий</div>
          {s.feed.length ? (
            <ol className="relative space-y-3 border-l border-line pl-4">
              {s.feed.map((e) => (
                <li key={e.id} className="relative text-sm">
                  <span className="absolute -left-[23px] top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-panel ring-2 ring-panel">
                    {FEED_ICON[e.event] ?? <span className="h-1.5 w-1.5 rounded-full bg-muted" />}
                  </span>
                  <div className="leading-snug text-slate-200">{e.message}</div>
                  <div className="text-[11px] text-muted">{relativeTime(e.ts)}</div>
                </li>
              ))}
            </ol>
          ) : (
            <div className="py-10 text-center text-sm text-muted">Событий пока нет</div>
          )}
        </Card>
      </div>
    </div>
  );
}

function Kpi({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl bg-bg/60 px-3 py-2">
      <div className="text-xl font-semibold tabular-nums">{value.toLocaleString("ru-RU")}</div>
      <div className="text-[11px] text-muted">{label}</div>
    </div>
  );
}
