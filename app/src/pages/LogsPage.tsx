import { useState } from "react";
import { Card, ErrorBox, Spinner, cn, inputBase } from "../components/ui";
import { useLogs } from "../lib/hooks";
import type { StreamerOverview } from "../lib/types";

const LEVEL_CLS: Record<string, string> = {
  DEBUG: "text-slate-500",
  INFO: "text-sky-300",
  WARNING: "text-amber-300",
  ERROR: "text-red-400",
  CRITICAL: "text-red-500",
};

export function LogsPage({ streamers }: { streamers: StreamerOverview[] }) {
  const [level, setLevel] = useState("INFO");
  const [sid, setSid] = useState<number | undefined>();
  const { data, error, isLoading } = useLogs({ min_level: level, streamer_id: sid, limit: 500 });
  const names = new Map(streamers.map((o) => [o.streamer.id, o.streamer.display_name]));

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <h1 className="flex-1 text-2xl font-semibold">Журнал</h1>
        <select className={inputBase} value={sid ?? ""} onChange={(e) => setSid(e.target.value ? Number(e.target.value) : undefined)}>
          <option value="">Все стримеры</option>
          {streamers.map((o) => (
            <option key={o.streamer.id} value={o.streamer.id}>
              {o.streamer.display_name}
            </option>
          ))}
        </select>
        <select className={inputBase} value={level} onChange={(e) => setLevel(e.target.value)}>
          <option value="DEBUG">DEBUG+</option>
          <option value="INFO">INFO+</option>
          <option value="WARNING">WARNING+</option>
          <option value="ERROR">ERROR+</option>
        </select>
      </div>
      <ErrorBox error={error} />
      <Card className="p-0">
        {isLoading ? (
          <Spinner className="m-5" />
        ) : !data?.length ? (
          <p className="p-5 text-sm text-muted">Записей нет.</p>
        ) : (
          <div className="max-h-[calc(100vh-180px)] overflow-auto font-mono text-xs">
            {data.map((l) => (
              <div key={l.id} className="flex gap-3 border-b border-line/50 px-4 py-1.5 select-text hover:bg-panel-2/40">
                <span className="shrink-0 text-muted">{new Date(l.ts).toLocaleString("ru-RU")}</span>
                <span className={cn("w-16 shrink-0", LEVEL_CLS[l.level])}>{l.level}</span>
                <span className="w-24 shrink-0 truncate text-violet-300">{l.streamer_id ? names.get(l.streamer_id) ?? `#${l.streamer_id}` : l.source}</span>
                <span className="whitespace-pre-wrap break-all text-slate-200">{l.message}</span>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
