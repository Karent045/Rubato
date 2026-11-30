import { CheckCircle2, AlertTriangle } from "lucide-react";
import type { StageState, TaskKind } from "../lib/types";
import { Badge, type Tone } from "./ui";

export const STAGE_TITLES: Record<TaskKind, string> = {
  record: "Запись",
  edit: "Монтаж",
  publish: "Публикация",
};

const STATE_META: Record<StageState, { tone: Tone; label: string }> = {
  off: { tone: "gray", label: "выключена" },
  on: { tone: "green", label: "включена" },
  running: { tone: "blue", label: "идёт" },
  error: { tone: "red", label: "ошибка" },
};

// «Монтаж» — мужской род: «выключен / включен»
const MASC: Partial<Record<StageState, string>> = { off: "выключен", on: "включен" };

export function StageBadge({ kind, state }: { kind: TaskKind; state: StageState }) {
  const meta = STATE_META[state];
  const label = kind === "edit" ? (MASC[state] ?? meta.label) : meta.label;
  return (
    <Badge tone={meta.tone} pulse={state === "running"}>
      {label}
    </Badge>
  );
}

export function HealthBadge({ problems }: { problems: string[] }) {
  if (problems.length === 0) {
    return (
      <div className="flex items-center gap-2 rounded-xl bg-emerald-500/10 px-3 py-2 text-sm text-emerald-300">
        <CheckCircle2 className="h-4 w-4" />
        Всё в порядке
      </div>
    );
  }
  return (
    <div className="space-y-1 rounded-xl bg-amber-500/10 px-3 py-2 text-sm text-amber-200">
      {problems.map((p) => (
        <div key={p} className="flex items-start gap-2">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          <span>{p}</span>
        </div>
      ))}
    </div>
  );
}
