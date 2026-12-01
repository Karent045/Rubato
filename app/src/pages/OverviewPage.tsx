import { Film, Plus, Radio, Send, Sprout } from "lucide-react";
import type { ReactNode } from "react";
import { ClipNowButton } from "../components/ClipNowButton";
import { FarmStats } from "../components/FarmStats";
import { HealthBadge, StageBadge, STAGE_TITLES } from "../components/status";
import { Avatar, Button, Card, Toggle } from "../components/ui";
import { relativeTime } from "../lib/format";
import { useDashboard, useUpdateStreamer } from "../lib/hooks";
import type { StreamerOverview, TaskKind } from "../lib/types";

const STAGE_ICONS: Record<TaskKind, ReactNode> = {
  record: <Radio className="h-4 w-4" />,
  edit: <Film className="h-4 w-4" />,
  publish: <Send className="h-4 w-4" />,
};

function StreamerCard({ o, onOpen }: { o: StreamerOverview; onOpen: () => void }) {
  const update = useUpdateStreamer(o.streamer.id);
  const s = o.streamer;
  const live = o.stages.find((x) => x.kind === "record")?.task?.progress?.live as { viewers?: number; title?: string } | undefined;
  return (
    <Card className="flex flex-col gap-4 transition-colors hover:border-accent/40">
      <div className="flex items-center gap-3">
        <button onClick={onOpen} className="flex min-w-0 flex-1 items-center gap-3 text-left">
          <Avatar name={s.display_name} url={s.avatar_url} size={44} />
          <div className="min-w-0">
            <div className="flex items-center gap-2 truncate font-semibold">
              {s.display_name}
              {live && (
                <span className="flex items-center gap-1 rounded-md bg-red-600 px-1.5 py-0.5 text-[10px] font-bold tracking-wide">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" /> LIVE {live.viewers?.toLocaleString("ru-RU")}
                </span>
              )}
            </div>
            <div className="truncate text-sm text-muted">twitch.tv/{s.login}</div>
          </div>
        </button>
        <Toggle checked={s.enabled} onChange={(v) => update.mutate({ enabled: v })} disabled={update.isPending} label="Стример включён" />
      </div>

      <div className="divide-y divide-line rounded-xl border border-line bg-bg/50">
        {o.stages.map((st) => (
          <div key={st.kind} className="flex items-center justify-between px-3 py-2.5 text-sm">
            <span className="flex items-center gap-2 text-slate-300">
              <span className="text-muted">{STAGE_ICONS[st.kind]}</span>
              {STAGE_TITLES[st.kind]}
            </span>
            <span className="flex items-center gap-3">
              <span className="text-xs text-muted">{relativeTime(st.task?.last_run_at)}</span>
              <StageBadge kind={st.kind} state={st.state} />
            </span>
          </div>
        ))}
      </div>

      <div className="flex gap-4 text-xs text-muted">
        <span>Роликов: <b className="text-slate-200">{o.stats.clips_total}</b></span>
        <span>Ждут: <b className="text-slate-200">{o.stats.clips_pending}</b></span>
        <span>Опубликовано: <b className="text-slate-200">{o.stats.clips_published}</b></span>
      </div>
      <QueueLine st={o.stats} />

      {live && <ClipNowButton streamerId={s.id} />}
      <HealthBadge problems={o.problems} />
    </Card>
  );
}

function Stat({ label, value, tone, onClick, hint }: { label: string; value: ReactNode; tone?: string; onClick?: () => void; hint?: string }) {
  return (
    <button
      onClick={onClick}
      disabled={!onClick}
      title={hint}
      className="rounded-2xl border border-line bg-panel px-4 py-3 text-left transition enabled:hover:border-accent/50"
    >
      <div className={`text-2xl font-semibold tabular-nums ${tone ?? ""}`}>{value}</div>
      <div className="text-xs text-muted">{label}</div>
    </button>
  );
}

function DashboardStrip({ onPublishing, onAccounts }: { onPublishing: () => void; onAccounts: () => void }) {
  const { data } = useDashboard();
  if (!data) return null;
  const next = data.next_publication_at;
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
      <Stat label="готово к публикации" value={data.clips_ready} />
      <Stat label="в очереди" value={data.queued} onClick={onPublishing} />
      <Stat label="публикуется сейчас" value={data.publishing} tone={data.publishing ? "text-sky-300" : ""} onClick={onPublishing} />
      <Stat label="опубликовано за 24 ч" value={data.published_24h} tone={data.published_24h ? "text-emerald-300" : ""} onClick={onPublishing} />
      <Stat
        label="следующая публикация"
        value={next ? (new Date(next).getTime() <= Date.now() ? "сейчас" : relativeTime(next)) : "—"}
        hint={next ? new Date(next).toLocaleString("ru-RU") : undefined}
        onClick={onPublishing}
      />
      {data.failed_24h || data.accounts_need_attention ? (
        <Stat
          label={data.accounts_need_attention ? "аккаунтов требуют входа" : "ошибок за 24 ч"}
          value={data.accounts_need_attention || data.failed_24h}
          tone="text-red-300"
          onClick={data.accounts_need_attention ? onAccounts : onPublishing}
        />
      ) : (
        <Stat label="ошибок за 24 ч" value={0} />
      )}
    </div>
  );
}

export function OverviewPage({
  data,
  onOpen,
  onAdd,
  onPublishing,
  onAccounts,
}: {
  data: StreamerOverview[];
  onOpen: (id: number) => void;
  onAdd: () => void;
  onPublishing: () => void;
  onAccounts: () => void;
}) {
  if (data.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 text-center">
        <Sprout className="h-12 w-12 text-accent-2" />
        <div>
          <h2 className="text-xl font-semibold">Ферма пока пустая</h2>
          <p className="mt-1 text-muted">Добавьте стримера — Clip Farm начнёт записывать его стримы и нарезать ролики.</p>
        </div>
        <Button variant="primary" onClick={onAdd}>
          <Plus className="h-4 w-4" />
          Добавить стримера
        </Button>
      </div>
    );
  }
  return (
    <div className="space-y-5">
      <DashboardStrip onPublishing={onPublishing} onAccounts={onAccounts} />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {data.map((o) => (
          <StreamerCard key={o.streamer.id} o={o} onOpen={() => onOpen(o.streamer.id)} />
        ))}
      </div>
      <FarmStats onOpenStreamer={onOpen} />
    </div>
  );
}

/** Что сейчас в работе: части записи в очереди на поиск моментов и ролики в очереди на монтаж. */
function QueueLine({ st }: { st: StreamerOverview["stats"] }) {
  const lag = st.oldest_wait_min ?? 0;
  if (!st.parts_waiting && !st.render_waiting && !st.last_analysis_error) {
    return st.last_analysis_at ? (
      <div className="text-xs text-muted">Последний поиск моментов: {relativeTime(st.last_analysis_at)}</div>
    ) : null;
  }
  return (
    <div className="space-y-1 rounded-lg bg-bg/60 px-3 py-2 text-xs">
      {st.parts_waiting > 0 && (
        <div className={lag > 40 ? "text-amber-300" : "text-slate-300"}>
          ⏳ Ждут поиска моментов: <b>{st.parts_waiting}</b> {plural(st.parts_waiting, "часть", "части", "частей")} записи
          {lag > 0 && <> · отставание {lag} мин</>}
          {lag > 40 && " — сервер не успевает, лучше оставить меньше стримеров"}
        </div>
      )}
      {st.render_waiting > 0 && (
        <div className="text-slate-300">
          🎬 В очереди монтажа: <b>{st.render_waiting}</b> {plural(st.render_waiting, "ролик", "ролика", "роликов")}
        </div>
      )}
      {st.last_analysis_error && <div className="text-red-300">⚠️ Ошибка поиска моментов: {st.last_analysis_error}</div>}
      {st.last_analysis_at && <div className="text-muted">Последний поиск: {relativeTime(st.last_analysis_at)}</div>}
    </div>
  );
}

function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}
