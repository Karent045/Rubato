import { Film, Rocket, RotateCcw, X } from "lucide-react";
import { useState } from "react";
import { TikTokIcon } from "../components/icons";
import { PublicationLine, PUB_STATUS } from "../components/PublicationChip";
import { Badge, Button, Card, ErrorBox, Spinner, cn } from "../components/ui";
import { mediaUrl } from "../lib/api";
import { usePublicationActions, usePublications } from "../lib/hooks";
import { errText, useToast } from "../lib/toast";
import type { QueueItem } from "../lib/types";

type View = "queue" | "history" | "failed";

function dayLabel(iso: string) {
  const d = new Date(iso);
  const today = new Date();
  const tomorrow = new Date(Date.now() + 86_400_000);
  const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  if (same(d, today)) return "Сегодня";
  if (same(d, tomorrow)) return "Завтра";
  return d.toLocaleDateString("ru-RU", { weekday: "long", day: "numeric", month: "long" });
}

function Row({ p, onOpenStreamer }: { p: QueueItem; onOpenStreamer: (id: number) => void }) {
  const { cancel, retry } = usePublicationActions();
  const toast = useToast();
  const onErr = (e: unknown) => toast({ kind: "error", title: "Не получилось", text: errText(e) });
  const time = p.status === "published" || p.status === "failed" ? p.finished_at ?? p.updated_at : p.scheduled_at;
  return (
    <div className="flex items-center gap-4 py-3">
      <div className="w-14 shrink-0 text-right text-sm tabular-nums text-muted">
        {time ? new Date(time).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }) : "—"}
      </div>
      <div className="h-16 w-9 shrink-0 overflow-hidden rounded-md bg-bg">
        {p.has_thumbnail ? (
          <img src={mediaUrl(`/api/clips/${p.clip_id}/thumbnail`, p.clip_id)} className="h-full w-full object-cover" alt="" />
        ) : (
          <Film className="m-auto mt-5 h-4 w-4 text-muted" />
        )}
      </div>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="truncate font-medium">{p.clip_title}</div>
        <div className="flex items-center gap-2 text-xs text-muted">
          <button className="hover:text-accent-2" onClick={() => onOpenStreamer(p.streamer_id)}>
            {p.streamer_name}
          </button>
          <span>→</span>
          <TikTokIcon className="h-3 w-3" />
          {p.account_name}
          {p.attempts > 1 && <span>· попытка {p.attempts}</span>}
        </div>
        {p.error && p.status !== "published" && <div className="text-xs text-red-300">{p.error}</div>}
      </div>
      <div className="w-52 shrink-0">
        <PublicationLine p={p} />
      </div>
      <div className="flex w-28 shrink-0 justify-end gap-1">
        {p.status === "scheduled" && (
          <>
            <Button variant="ghost" title="Опубликовать сейчас" onClick={() => retry.mutate(p.id, { onError: onErr })}>
              <Rocket className="h-4 w-4" />
            </Button>
            <Button variant="ghost" title="Отменить" onClick={() => cancel.mutate(p.id, { onError: onErr })}>
              <X className="h-4 w-4" />
            </Button>
          </>
        )}
        {(p.status === "failed" || p.status === "cancelled") && (
          <Button variant="ghost" onClick={() => retry.mutate(p.id, { onError: onErr })}>
            <RotateCcw className="h-4 w-4" /> Повтор
          </Button>
        )}
        {p.status === "published" && <Badge tone={PUB_STATUS.published.tone}>готово</Badge>}
      </div>
    </div>
  );
}

export function PublishingPage({ onOpenStreamer }: { onOpenStreamer: (id: number) => void }) {
  const [view, setView] = useState<View>("queue");
  const { data, isLoading, error } = usePublications(view);
  const groups = new Map<string, QueueItem[]>();
  for (const p of data ?? []) {
    const t = view === "queue" ? p.scheduled_at : p.finished_at ?? p.updated_at ?? p.scheduled_at;
    const k = dayLabel(t);
    groups.set(k, [...(groups.get(k) ?? []), p]);
  }
  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="flex items-center gap-4">
        <div className="flex-1">
          <h1 className="text-2xl font-semibold">Публикации</h1>
          <p className="text-muted">Очередь по расписанию, история и ошибки по всем стримерам.</p>
        </div>
        <div className="flex rounded-xl bg-panel p-1 ring-1 ring-line">
          {(
            [
              ["queue", "Очередь"],
              ["history", "История"],
              ["failed", "Ошибки"],
            ] as [View, string][]
          ).map(([v, l]) => (
            <button
              key={v}
              onClick={() => setView(v)}
              className={cn("rounded-lg px-4 py-1.5 text-sm", view === v ? "bg-accent text-white" : "text-muted hover:text-white")}
            >
              {l}
            </button>
          ))}
        </div>
      </div>
      <ErrorBox error={error} />
      {isLoading ? (
        <Spinner />
      ) : !data?.length ? (
        <Card className="py-12 text-center text-muted">
          {view === "queue"
            ? "Очередь пуста. Откройте ролик на странице стримера и нажмите «В очередь» или «Опубликовать сейчас»."
            : view === "failed"
              ? "Ошибок нет 🎉"
              : "Пока ничего не опубликовано."}
        </Card>
      ) : (
        [...groups.entries()].map(([day, items]) => (
          <Card key={day} className="py-2">
            <div className="border-b border-line py-2 text-sm font-semibold capitalize">{day}</div>
            <div className="divide-y divide-line/60">
              {items.map((p) => (
                <Row key={p.id} p={p} onOpenStreamer={onOpenStreamer} />
              ))}
            </div>
          </Card>
        ))
      )}
    </div>
  );
}
