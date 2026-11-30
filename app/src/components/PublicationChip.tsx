import { AlertTriangle, CheckCircle2, Clock, ExternalLink, Loader2, Lock } from "lucide-react";
import { openExternal } from "../lib/api";
import { relativeTime } from "../lib/format";
import type { Publication, PublicationStatus } from "../lib/types";
import { Badge, type Tone } from "./ui";

export const PUB_STATUS: Record<PublicationStatus, { label: string; tone: Tone }> = {
  scheduled: { label: "в очереди", tone: "amber" },
  uploading: { label: "загрузка", tone: "blue" },
  processing: { label: "обработка TikTok", tone: "blue" },
  published: { label: "опубликован", tone: "green" },
  failed: { label: "ошибка", tone: "red" },
  cancelled: { label: "отменён", tone: "gray" },
};

/** Компактная строка статуса публикации: время, прогресс, ссылка. */
export function PublicationLine({ p, accountName }: { p: Publication; accountName?: string }) {
  const name = accountName ? <span className="truncate text-muted">{accountName}</span> : null;
  if (p.status === "uploading" || p.status === "processing") {
    return (
      <div className="space-y-1">
        <div className="flex items-center gap-2 text-xs">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
          <span>{p.status === "uploading" ? `Загрузка ${Math.round(p.progress * 100)}%` : "TikTok обрабатывает…"}</span>
          {name}
        </div>
        <div className="h-1 overflow-hidden rounded-full bg-line">
          <div className="h-full rounded-full bg-sky-400 transition-all" style={{ width: `${Math.max(4, p.progress * 100)}%` }} />
        </div>
      </div>
    );
  }
  if (p.status === "scheduled") {
    return (
      <div className="flex items-center gap-2 text-xs">
        <Clock className="h-3.5 w-3.5 text-amber-400" />
        <span title={new Date(p.scheduled_at).toLocaleString("ru-RU")}>
          {new Date(p.scheduled_at).getTime() <= Date.now() ? "сейчас" : relativeTime(p.scheduled_at)}
        </span>
        {name}
        {p.error && <AlertTriangle className="h-3.5 w-3.5 text-amber-400" aria-label={p.error} />}
      </div>
    );
  }
  if (p.status === "published") {
    return (
      <div className="flex items-center gap-2 text-xs">
        {p.privacy_level === "SELF_ONLY" ? <Lock className="h-3.5 w-3.5 text-emerald-400" /> : <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />}
        {p.url ? (
          <button className="inline-flex items-center gap-1 text-emerald-300 hover:underline" onClick={() => openExternal(p.url!)}>
            {p.note ? "в профиль" : "открыть"} <ExternalLink className="h-3 w-3" />
          </button>
        ) : (
          <span className="text-emerald-300">{p.note ?? "опубликован"}</span>
        )}
        {name}
      </div>
    );
  }
  return (
    <div className="flex items-center gap-2 text-xs">
      <Badge tone={PUB_STATUS[p.status].tone}>{PUB_STATUS[p.status].label}</Badge>
      {name}
    </div>
  );
}
