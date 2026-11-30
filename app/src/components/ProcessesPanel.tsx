import { Cpu, HardDrive, MemoryStick, Skull } from "lucide-react";
import { useState } from "react";
import { relativeTime } from "../lib/format";
import { useKillProcess, useSystem } from "../lib/hooks";
import { Badge, Button, Collapsible, ErrorBox, Spinner } from "./ui";

function Meter({ icon, label, value, max = 100, suffix = "%" }: { icon: React.ReactNode; label: string; value: number; max?: number; suffix?: string }) {
  const pct = Math.min(100, (value / max) * 100);
  return (
    <div className="rounded-xl bg-bg p-3">
      <div className="mb-2 flex items-center justify-between text-xs text-muted">
        <span className="flex items-center gap-1.5">{icon}{label}</span>
        <span className="text-slate-200">{value.toFixed(0)}{suffix}</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-line">
        <div className={`h-full rounded-full ${pct > 85 ? "bg-red-400" : "bg-accent"}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function Body() {
  const { data, error, isLoading } = useSystem(true);
  const kill = useKillProcess();
  const [confirm, setConfirm] = useState<number | null>(null);
  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorBox error={error} />;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Meter icon={<Cpu className="h-3.5 w-3.5" />} label="CPU" value={data.cpu_percent} />
        <Meter icon={<MemoryStick className="h-3.5 w-3.5" />} label="RAM" value={data.memory_percent} />
        <Meter
          icon={<HardDrive className="h-3.5 w-3.5" />}
          label={`Диск (свободно ${data.disk_free_gb} ГБ)`}
          value={(data.disk_used_gb / data.disk_total_gb) * 100}
        />
        {data.gpu.length > 0 ? (
          <Meter icon={<Cpu className="h-3.5 w-3.5" />} label={data.gpu[0].name} value={data.gpu[0].util} />
        ) : (
          <div className="flex items-center rounded-xl bg-bg p-3 text-xs text-muted">GPU NVIDIA не найден</div>
        )}
      </div>
      {data.processes.length === 0 ? (
        <p className="text-sm text-muted">Сейчас нет запущенных процессов streamlink / ffmpeg / whisper.</p>
      ) : (
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted">
            <tr>
              <th className="py-1 font-normal">Процесс</th>
              <th className="font-normal">PID</th>
              <th className="font-normal">CPU</th>
              <th className="font-normal">RAM</th>
              <th className="font-normal">Запущен</th>
              <th />
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {data.processes.map((p) => (
              <tr key={p.pid}>
                <td className="py-2">
                  <div className="flex items-center gap-2">
                    <Badge tone={p.kind === "other" ? "gray" : "violet"}>{p.kind}</Badge>
                    <span className="max-w-md truncate text-xs text-muted" title={p.cmdline}>{p.cmdline}</span>
                  </div>
                </td>
                <td>{p.pid}</td>
                <td>{p.cpu_percent.toFixed(0)}%</td>
                <td>{p.memory_mb} МБ</td>
                <td className="text-muted">{relativeTime(p.started_at)}</td>
                <td className="text-right">
                  {confirm === p.pid ? (
                    <Button variant="danger" loading={kill.isPending} onClick={() => kill.mutate(p.pid, { onSettled: () => setConfirm(null) })}>
                      Точно убить?
                    </Button>
                  ) : (
                    <Button variant="ghost" onClick={() => setConfirm(p.pid)}>
                      <Skull className="h-4 w-4" />
                      Убить
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <ErrorBox error={kill.error} />
    </div>
  );
}

export function ProcessesPanel() {
  // Body монтируется только при раскрытии → опрос системы идёт, только когда панель открыта.
  return (
    <Collapsible title="Процессы на ПК">
      <Body />
    </Collapsible>
  );
}
