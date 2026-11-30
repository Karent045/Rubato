import { ArrowLeft, MessageSquare, Minus, Paperclip, Plus, RotateCcw, Scissors, Sparkles, Volume2, X } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { Badge, Button, Card, ErrorBox, Spinner, cn, inputCls } from "../components/ui";
import { absUrl, openExternal } from "../lib/api";
import { useStreamer } from "../lib/hooks";
import { fmtDur, useStreamActions, useTimeline, type Timeline } from "../lib/streams";
import { errText, useToast } from "../lib/toast";

const H = 280;
const PAD_T = 24;
const PLOT = H - PAD_T - 28;

/** Заливка под графиком: каждый сплошной участок замыкается на базовую линию отдельно. */
function area(vals: (number | null)[], w: number, step: number, dur: number, norm: (v: number) => number): string {
  const base = PAD_T + PLOT;
  let d = "";
  let run: string[] = [];
  let x0 = 0;
  let xl = 0;
  const flush = () => {
    if (run.length) d += `M${x0.toFixed(1)},${base}L${run.join("L")}L${xl.toFixed(1)},${base}Z`;
    run = [];
  };
  vals.forEach((v, i) => {
    const x = ((i * step) / dur) * w;
    if (v == null) return flush();
    if (!run.length) x0 = x;
    xl = x;
    run.push(`${x.toFixed(1)},${(PAD_T + PLOT * (1 - Math.max(0, Math.min(1, norm(v))))).toFixed(1)}`);
  });
  flush();
  return d;
}

function path(vals: (number | null)[], w: number, step: number, dur: number, norm: (v: number) => number): string {
  let d = "";
  let pen = false;
  vals.forEach((v, i) => {
    if (v == null) {
      pen = false;
      return;
    }
    const x = ((i * step) / dur) * w;
    const y = PAD_T + PLOT * (1 - Math.max(0, Math.min(1, norm(v))));
    d += `${pen ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`;
    pen = true;
  });
  return d;
}

function Chart({ tl, minScore, sel, setSel, zoom }: { tl: Timeline; minScore: number; sel: [number, number] | null; setSel: (s: [number, number] | null) => void; zoom: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const drag = useRef<number | null>(null);
  const dur = Math.max(1, tl.duration);
  const width = 1000 * zoom;
  const chatMax = useMemo(() => Math.max(1, ...tl.chat.map((x) => x ?? 0)), [tl.chat]);
  const toT = (e: React.PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    return Math.max(0, Math.min(dur, ((e.clientX - r.left) / r.width) * dur));
  };
  const x = (t: number) => (t / dur) * width;
  const at = hover != null ? Math.floor(hover / tl.step) : null;
  const ticks = Math.max(1, Math.round((dur / 10) / (zoom * 1)));
  const tickStep = [30, 60, 120, 300, 600, 900, 1800, 3600].find((s) => s >= ticks) ?? 3600;

  return (
    <div className="overflow-x-auto">
      <div
        ref={box}
        style={{ width: `${zoom * 100}%`, minWidth: "100%" }}
        className="relative cursor-crosshair touch-none select-none"
        onPointerDown={(e) => {
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          drag.current = toT(e);
          setSel(null);
        }}
        onPointerMove={(e) => {
          const t = toT(e);
          setHover(t);
          if (drag.current != null && Math.abs(t - drag.current) > 1) setSel([Math.min(drag.current, t), Math.max(drag.current, t)]);
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerLeave={() => setHover(null)}
      >
        <svg viewBox={`0 0 ${width} ${H}`} preserveAspectRatio="none" className="block h-[280px] w-full">
          <defs>
            <linearGradient id="sc" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="#facc15" stopOpacity="0.55" />
              <stop offset="1" stopColor="#facc15" stopOpacity="0.02" />
            </linearGradient>
          </defs>
          {/* сетка времени */}
          {Array.from({ length: Math.floor(dur / tickStep) + 1 }, (_, i) => i * tickStep).map((t) => (
            <line key={t} x1={x(t)} x2={x(t)} y1={PAD_T} y2={H - 28} stroke="#262b3d" strokeWidth="1" vectorEffect="non-scaling-stroke" />
          ))}
          {/* границы частей записи */}
          {tl.segments.slice(1).map((sg) => (
            <line key={sg.id} x1={x(sg.offset)} x2={x(sg.offset)} y1={PAD_T} y2={H - 28} stroke="#475569" strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />
          ))}
          {/* ролики */}
          {tl.clips.map((c) => (
            <rect key={c.id} x={x(c.start)} width={Math.max(2, x(c.end) - x(c.start))} y={PAD_T} height={PLOT} fill={c.origin === "manual" ? "#38bdf8" : "#22c55e"} opacity="0.16" />
          ))}
          {/* чат — столбики */}
          {tl.chat.map((v, i) =>
            v ? <rect key={i} x={x(i * tl.step)} width={Math.max(1, x(tl.step) - 0.5)} y={PAD_T + PLOT * (1 - v / chatMax)} height={PLOT * (v / chatMax)} fill="#8b5cf6" opacity="0.55" /> : null,
          )}
          {/* звук */}
          <path d={path(tl.audio, width, tl.step, dur, (v) => (v + 60) / 60)} fill="none" stroke="#22d3ee" strokeWidth="1.2" opacity="0.8" vectorEffect="non-scaling-stroke" />
          {/* оценка */}
          <path d={area(tl.score, width, tl.step, dur, (v) => v / 100)} fill="url(#sc)" stroke="none" />
          <path d={path(tl.score, width, tl.step, dur, (v) => v / 100)} fill="none" stroke="#facc15" strokeWidth="2" vectorEffect="non-scaling-stroke" />
          <line x1={0} x2={width} y1={PAD_T + PLOT * (1 - minScore / 100)} y2={PAD_T + PLOT * (1 - minScore / 100)} stroke="#facc15" strokeDasharray="6 5" opacity="0.5" vectorEffect="non-scaling-stroke" />
          {/* выделение */}
          {sel && <rect x={x(sel[0])} width={x(sel[1]) - x(sel[0])} y={PAD_T - 6} height={PLOT + 12} fill="#ffffff" opacity="0.12" stroke="#fff" strokeOpacity="0.6" vectorEffect="non-scaling-stroke" />}
          {hover != null && <line x1={x(hover)} x2={x(hover)} y1={PAD_T} y2={H - 28} stroke="#fff" opacity="0.5" vectorEffect="non-scaling-stroke" />}
        </svg>
        {Array.from({ length: Math.floor(dur / tickStep) + 1 }, (_, i) => i * tickStep).map((t) => (
          <span key={t} className="pointer-events-none absolute bottom-1.5 pl-1 text-[11px] text-muted" style={{ left: `${(t / dur) * 100}%` }}>
            {fmtDur(t)}
          </span>
        ))}
        {/* клипы зрителей */}
        {tl.viewer_clips.map((c, i) => (
          <button
            key={i}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => openExternal(c.url)}
            title={`Клип зрителей: «${c.title}» · ${c.views} просмотров`}
            className="absolute top-0 -translate-x-1/2 rounded-full bg-pink-500 p-1 shadow-lg hover:scale-110"
            style={{ left: `${(c.t / dur) * 100}%` }}
          >
            <Paperclip className="h-3 w-3" />
          </button>
        ))}
        {hover != null && at != null && (
          <div className="pointer-events-none absolute top-6 z-10 rounded-lg border border-line bg-panel-2/95 px-2.5 py-1.5 text-xs shadow-xl" style={{ left: `calc(${(hover / dur) * 100}% + 10px)` }}>
            <div className="font-semibold">{fmtDur(hover)}</div>
            <div className="text-violet-300">чат: {Math.round(tl.chat[at] ?? 0)} / 2 с</div>
            <div className="text-cyan-300">звук: {tl.audio[at] != null ? `${Math.round(tl.audio[at]!)} дБ` : "—"}</div>
            <div className="text-yellow-300">оценка: {Math.round(tl.score[at] ?? 0)}</div>
          </div>
        )}
      </div>
    </div>
  );
}

export function TimelinePage({ streamerId, streamId, onBack }: { streamerId: number; streamId: string; onBack: () => void }) {
  const { data: tl, error, isLoading } = useTimeline(streamerId, streamId);
  const st = useStreamer(streamerId);
  const act = useStreamActions(streamerId);
  const toast = useToast();
  const [sel, setSel] = useState<[number, number] | null>(null);
  const [zoom, setZoom] = useState(1);
  const [title, setTitle] = useState("");
  const minScore = st.data?.streamer.edit_settings.min_score ?? 60;

  if (isLoading) return <Spinner className="mx-auto mt-20 h-8 w-8" />;
  if (error || !tl) return <ErrorBox error={error ?? "Нет данных"} />;
  const analyzing = tl.segments.some((s) => s.status === "done" || s.status === "recording");
  const failed = tl.segments.filter((s) => s.status === "error");
  const selLen = sel ? sel[1] - sel[0] : 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <button onClick={onBack} className="rounded-lg p-2 text-muted hover:bg-panel-2 hover:text-white">
          <ArrowLeft className="h-5 w-5" />
        </button>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-2xl font-semibold">{tl.title || "Запись стрима"}</h1>
          <p className="text-sm text-muted">
            {new Date(tl.started_at).toLocaleString("ru-RU", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}
            {tl.game && ` · ${tl.game}`} · {fmtDur(tl.duration)} · {tl.segments.length} частей
          </p>
        </div>
        {analyzing && (
          <Badge tone="blue" pulse>
            ищем моменты…
          </Badge>
        )}
        <div className="flex items-center gap-1 rounded-xl bg-panel p-1 ring-1 ring-line">
          <button className="rounded-lg p-1.5 text-muted hover:text-white disabled:opacity-40" disabled={zoom <= 1} onClick={() => setZoom((z) => Math.max(1, z / 2))} title="Отдалить">
            <Minus className="h-4 w-4" />
          </button>
          <span className="w-10 text-center text-xs text-muted">×{zoom}</span>
          <button className="rounded-lg p-1.5 text-muted hover:text-white disabled:opacity-40" disabled={zoom >= 32} onClick={() => setZoom((z) => Math.min(32, z * 2))} title="Приблизить">
            <Plus className="h-4 w-4" />
          </button>
        </div>
      </div>

      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-4 text-xs text-muted">
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-violet-500" /> <MessageSquare className="h-3.5 w-3.5" /> активность чата
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-0.5 w-4 bg-cyan-400" /> <Volume2 className="h-3.5 w-3.5" /> громкость
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-yellow-400" /> <Sparkles className="h-3.5 w-3.5" /> оценка момента (пунктир — порог {minScore})
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-green-500/60" /> найденные ролики
          </span>
          <span className="flex items-center gap-1.5">
            <Paperclip className="h-3.5 w-3.5 text-pink-400" /> клипы зрителей
          </span>
          <span className="ml-auto">Зажмите и потяните по графику, чтобы выделить отрезок</span>
        </div>
        <Chart tl={tl} minScore={minScore} sel={sel} setSel={setSel} zoom={zoom} />
      </Card>

      {failed.map((f) => (
        <div key={f.id} className="flex items-center justify-between rounded-xl bg-red-500/10 px-4 py-2 text-sm text-red-200">
          <span>Часть с {fmtDur(f.offset)}: {f.error}</span>
          <Button variant="ghost" onClick={() => act.reanalyze.mutate(f.id)}>
            <RotateCcw className="h-4 w-4" /> Повторить
          </Button>
        </div>
      ))}

      {sel && selLen >= 1 && (
        <Card className="grid grid-cols-1 gap-5 border-accent/40 md:grid-cols-[360px_1fr]">
          <video key={`${sel[0]}-${sel[1]}`} src={absUrl(`/api/streamers/${streamerId}/streams/${encodeURIComponent(streamId)}/preview.mp4?start=${sel[0].toFixed(1)}&end=${sel[1].toFixed(1)}`)} controls autoPlay className="aspect-video w-full rounded-xl bg-black" />
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-lg font-semibold">
                  {fmtDur(sel[0])} — {fmtDur(sel[1])}
                </div>
                <div className={cn("text-sm", selLen < 3 || selLen > 180 ? "text-red-300" : "text-muted")}>
                  {selLen.toFixed(1)} с {selLen > 180 ? "· больше 3 минут" : selLen < 3 ? "· меньше 3 секунд" : selLen > 60 ? "· для Shorts лучше до 60 с" : ""}
                </div>
              </div>
              <button className="rounded-lg p-1.5 text-muted hover:bg-panel-2 hover:text-white" onClick={() => setSel(null)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex gap-2">
              {[-5, -1].map((d) => (
                <Button key={d} variant="ghost" onClick={() => setSel([Math.max(0, sel[0] + d), sel[1]])}>
                  начало {d}с
                </Button>
              ))}
              {[1, 5].map((d) => (
                <Button key={d} variant="ghost" onClick={() => setSel([sel[0], Math.min(tl.duration, sel[1] + d)])}>
                  конец +{d}с
                </Button>
              ))}
            </div>
            <input className={inputCls} placeholder="Заголовок ролика (хук)" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
            <Button
              variant="primary"
              loading={act.clip.isPending}
              disabled={selLen < 3 || selLen > 180}
              onClick={() =>
                act.clip.mutate(
                  { stream: streamId, start: sel[0], end: sel[1], title },
                  {
                    onSuccess: () => {
                      toast({ kind: "success", title: "Ролик создан", text: "Он смонтируется в стиле из Студии и появится в галерее." });
                      setSel(null);
                      setTitle("");
                    },
                    onError: (e) => toast({ kind: "error", title: "Не получилось", text: errText(e) }),
                  },
                )
              }
            >
              <Scissors className="h-4 w-4" /> Сделать ролик
            </Button>
          </div>
        </Card>
      )}

      <Card>
        <h2 className="mb-3 text-lg font-semibold">Ролики из этого стрима ({tl.clips.length})</h2>
        {!tl.clips.length ? (
          <p className="text-sm text-muted">{analyzing ? "Моменты ещё ищутся…" : "Моментов выше порога не нашлось — выделите отрезок на графике вручную или снизьте «Мин. оценку» в настройках монтажа."}</p>
        ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-6">
            {tl.clips
              .slice()
              .sort((a, b) => a.start - b.start)
              .map((c) => (
                <button key={c.id} onClick={() => setSel([c.start, c.end])} className="group space-y-1.5 text-left">
                  <div className="relative aspect-[9/16] overflow-hidden rounded-xl bg-bg ring-1 ring-line group-hover:ring-accent">
                    {c.has_thumbnail && <img src={absUrl(`/api/clips/${c.id}/thumbnail`)} className="h-full w-full object-cover" alt="" />}
                    {c.score > 0 && <span className="absolute left-1.5 top-1.5 rounded-md bg-accent/90 px-1.5 py-0.5 text-[11px] font-bold">🔥 {Math.round(c.score)}</span>}
                    {(c.render_status === "queued" || c.render_status === "rendering") && <span className="absolute inset-x-1.5 bottom-1.5 rounded-md bg-black/70 px-1.5 py-0.5 text-center text-[11px]">монтируется…</span>}
                  </div>
                  <div className="line-clamp-2 text-xs font-medium">{c.title}</div>
                  <div className="text-[11px] text-muted">
                    {fmtDur(c.start)} · {Math.round(c.end - c.start)} с{c.origin === "manual" ? " · вручную" : ""}
                  </div>
                </button>
              ))}
          </div>
        )}
      </Card>
    </div>
  );
}
