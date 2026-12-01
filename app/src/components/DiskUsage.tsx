import { useQuery } from "@tanstack/react-query";
import { HardDrive } from "lucide-react";
import { request } from "../lib/api";

interface Disk {
  path: string;
  total: number;
  used: number;
  free: number;
  recordings: number;
  recordings_files: number;
  clips: number;
  clips_files: number;
  app_other: number;
  recordings_limit: number;
  keep_h: number;
}

const gb = (b: number) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(1)} ГБ` : `${Math.round(b / 1024 ** 2)} МБ`);

/** Заполненность диска: записи / ролики / база и прочее Clip Farm / чужие файлы / свободно. */
export function DiskUsage() {
  const { data: d } = useQuery({ queryKey: ["disk"], queryFn: () => request<Disk>("/api/system/disk"), refetchInterval: 15000 });
  if (!d) return null;
  const occupied = d.total - d.free; // на серверах часть места зарезервирована — считаем от свободного
  const other = Math.max(0, occupied - d.recordings - d.clips - d.app_other);
  const parts = [
    { label: "Записи стримов", value: d.recordings, color: "#9887ef", note: `${d.recordings_files} файл.` },
    { label: "Ролики", value: d.clips, color: "#00a888", note: `${d.clips_files} файл.` },
    { label: "База и прочее Clip Farm", value: d.app_other, color: "#e76624" },
    { label: "Система и другие файлы", value: other, color: "#5b6178" },
  ];
  const pct = Math.round((occupied / d.total) * 100);
  const warn = d.free / d.total < 0.1;
  return (
    <div className="space-y-3 rounded-xl border border-line bg-bg/50 p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <HardDrive className="h-4 w-4 text-accent-2" /> Диск
        </div>
        <div className={warn ? "text-sm font-semibold text-red-300" : "text-sm text-slate-300"}>
          свободно <b className="tabular-nums text-slate-100">{gb(d.free)}</b> из {gb(d.total)} · занято {pct}%
        </div>
      </div>
      <div className="flex h-3 w-full overflow-hidden rounded-full bg-panel-2" role="img" aria-label={`Диск занят на ${pct}%`}>
        {parts.map((p) =>
          p.value > 0 ? (
            <div
              key={p.label}
              title={`${p.label}: ${gb(p.value)}`}
              className="h-full border-r-2 border-panel last:border-r-0"
              style={{ width: `${(p.value / d.total) * 100}%`, background: p.color, minWidth: 3 }}
            />
          ) : null,
        )}
      </div>
      <div className="grid grid-cols-1 gap-1.5 text-sm sm:grid-cols-2">
        {parts.map((p) => (
          <div key={p.label} className="flex items-center gap-2 text-slate-300">
            <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: p.color }} />
            <span className="truncate">{p.label}</span>
            <span className="ml-auto tabular-nums text-slate-100">{gb(p.value)}</span>
            {p.note && <span className="text-[11px] text-muted">{p.note}</span>}
          </div>
        ))}
      </div>
      <div className="text-xs text-muted">
        Записям выделено до {gb(d.recordings_limit)} — при превышении старые нарезанные записи удаляются сами.
        {warn && <span className="text-red-300"> Места мало: включите «Удалять через 1 час» ниже или удалите записи.</span>}
      </div>
    </div>
  );
}
