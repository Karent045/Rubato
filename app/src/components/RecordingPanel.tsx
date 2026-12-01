import { ClipNowButton } from "./ClipNowButton";
import { ChevronRight, CloudDownload, FileVideo, Film, Loader2, Radio, RefreshCw, Square, Trash2, Users } from "lucide-react";
import { useRef, useState } from "react";
import { relativeTime } from "../lib/format";
import { fmtBytes, fmtDur, streamsApi, useLive, useStreamActions, useStreams, type StreamItem } from "../lib/streams";
import { errText, useToast } from "../lib/toast";
import { Badge, Button, Card, Modal, cn, inputCls, type Tone } from "./ui";

/** Блок «В эфире / не в эфире» в колонке «Запись». */
export function LiveBlock({ streamerId }: { streamerId: number }) {
  const { data } = useLive(streamerId);
  const { stop } = useStreamActions(streamerId);
  const live = data?.live;
  const sess = data?.session;
  const [, tick] = useState(0);
  if (!data) return null;
  if (live || sess) {
    const since = sess ? Date.now() / 1000 - sess.since : 0;
    return (
      <div className="my-2 space-y-2 rounded-2xl bg-red-500/10 p-3 ring-1 ring-red-500/30" onMouseEnter={() => tick((x) => x + 1)}>
        <div className="flex items-center gap-2">
          <span className="flex items-center gap-1.5 rounded-md bg-red-600 px-1.5 py-0.5 text-[11px] font-bold tracking-wide">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" /> {sess?.kind === "vod" ? "VOD" : "В ЭФИРЕ"}
          </span>
          {live && (
            <span className="flex items-center gap-1 text-xs text-red-200">
              <Users className="h-3.5 w-3.5" /> {live.viewers.toLocaleString("ru-RU")}
            </span>
          )}
          {live && <span className="ml-auto text-xs text-muted">{fmtDur((Date.now() - new Date(live.started_at).getTime()) / 1000)}</span>}
        </div>
        {live && (
          <div className="text-sm">
            <div className="line-clamp-2 font-medium">{live.title}</div>
            <div className="text-xs text-muted">{live.game}</div>
          </div>
        )}
        {sess && (
          <div className="flex items-center justify-between gap-2 text-xs text-slate-300">
            <span className="flex items-center gap-1.5">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-red-300" />
              {sess.kind === "vod" ? "Скачивается" : "Запись"} {fmtDur(since)} · {sess.segments} {sess.segments === 1 ? "кусок" : "куска"} · {fmtBytes(sess.bytes)}
              {sess.kind === "live" && ` · чат ${sess.chat_messages.toLocaleString("ru-RU")}`}
            </span>
            <button className="rounded-md p-1 text-red-300 hover:bg-red-500/20" title="Остановить запись" onClick={() => stop.mutate()}>
              <Square className="h-3.5 w-3.5 fill-current" />
            </button>
          </div>
        )}
        {sess?.kind === "live" && <ClipNowButton streamerId={streamerId} className="w-full" />}
      </div>
    );
  }
  return (
    <div className="my-2 flex items-center justify-between rounded-2xl bg-bg p-3 text-xs text-muted">
      <span className="flex items-center gap-2">
        <Radio className="h-4 w-4" />
        {data.error ? <span className="text-amber-300">{data.error}</span> : <>Не в эфире · проверено {relativeTime(data.checked_at)}</>}
      </span>
      <button className="rounded-md p-1 hover:bg-panel-2 hover:text-white" title="Проверить сейчас" onClick={() => streamsApi.checkLive(streamerId)}>
        <RefreshCw className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

const STATE: Record<StreamItem["state"], { label: string; tone: Tone }> = {
  recording: { label: "идёт запись", tone: "red" },
  analyzing: { label: "ищем моменты", tone: "blue" },
  ready: { label: "готово", tone: "green" },
  error: { label: "ошибка", tone: "red" },
  deleted: { label: "файлы удалены", tone: "gray" },
};
const KIND: Record<StreamItem["kind"], string> = { live: "Стрим", vod: "VOD", import: "Файл" };

/** Список стримов/записей с переходом на таймлайн. */
export function StreamsList({ streamerId, onOpen }: { streamerId: number; onOpen: (streamId: string) => void }) {
  const { data } = useStreams(streamerId);
  const act = useStreamActions(streamerId);
  const toast = useToast();
  const [vodOpen, setVodOpen] = useState(false);
  const [vodUrl, setVodUrl] = useState("");
  const [confirm, setConfirm] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="flex flex-1 items-center gap-2 text-lg font-semibold">
          <Film className="h-5 w-5 text-accent-2" /> Стримы и записи <span className="text-muted">({data?.length ?? 0})</span>
        </h2>
        <Button onClick={() => setVodOpen(true)}>
          <CloudDownload className="h-4 w-4" /> VOD по ссылке
        </Button>
        <Button onClick={() => fileRef.current?.click()} loading={act.importFile.isPending}>
          <FileVideo className="h-4 w-4" /> Загрузить запись
        </Button>
        <input
          ref={fileRef}
          type="file"
          hidden
          accept="video/*,.ts,.mkv,.flv"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            act.importFile.mutate(f, {
              onSuccess: (r) => {
                toast({ kind: "success", title: "Запись загружена", text: "Ищем лучшие моменты — это займёт пару минут." });
                onOpen(r.stream_id);
              },
              onError: (err) => toast({ kind: "error", title: "Не загружено", text: errText(err) }),
            });
          }}
        />
      </div>
      {!data?.length ? (
        <p className="rounded-2xl bg-bg p-6 text-center text-sm text-muted">
          Когда стример выйдет в эфир, запись начнётся сама. А пока можно скачать прошлый стрим по ссылке на VOD или загрузить свою запись — Clip Farm найдёт в ней лучшие моменты.
        </p>
      ) : (
        <div className="divide-y divide-line">
          {data.map((st) => (
            <div key={st.stream_id} className="group flex items-center gap-4 py-3">
              <button className="flex min-w-0 flex-1 items-center gap-4 text-left" onClick={() => onOpen(st.stream_id)}>
                <div className="w-24 shrink-0 text-xs text-muted">
                  <div className="text-sm text-slate-200">{new Date(st.started_at).toLocaleDateString("ru-RU", { day: "numeric", month: "short" })}</div>
                  {new Date(st.started_at).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })} · {KIND[st.kind]}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{st.title || "Без названия"}</div>
                  <div className="truncate text-xs text-muted">
                    {[st.game, fmtDur(st.duration_s), `${st.segments} ч.`, st.messages ? `${st.messages.toLocaleString("ru-RU")} сообщений` : null, st.size_bytes ? fmtBytes(st.size_bytes) : null]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                  {st.error && <div className="truncate text-xs text-red-300">{st.error}</div>}
                </div>
                <Badge tone="violet">{st.clips} роликов</Badge>
                <Badge tone={STATE[st.state].tone} pulse={st.state === "recording" || st.state === "analyzing"}>
                  {STATE[st.state].label}
                </Badge>
                <ChevronRight className="h-4 w-4 text-muted" />
              </button>
              {confirm === st.stream_id ? (
                <Button variant="danger" onClick={() => act.remove.mutate(st.stream_id, { onSettled: () => setConfirm(null), onError: (e) => toast({ kind: "error", title: "Не удалено", text: errText(e) }) })}>
                  Удалить файлы?
                </Button>
              ) : (
                <button className={cn("rounded-lg p-1.5 text-muted transition hover:bg-panel-2 hover:text-red-300 sm:opacity-0 sm:group-hover:opacity-100")} title="Удалить запись (ролики останутся)" onClick={() => setConfirm(st.stream_id)}>
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {vodOpen && (
        <Modal title="Скачать прошлый стрим (VOD)" onClose={() => setVodOpen(false)}>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              act.vod.mutate(vodUrl, {
                onSuccess: () => {
                  toast({ kind: "success", title: "Скачивание началось", text: "Запись появится в списке, моменты найдутся сами." });
                  setVodOpen(false);
                  setVodUrl("");
                },
                onError: (err) => toast({ kind: "error", title: "Не получилось", text: errText(err) }),
              });
            }}
          >
            <p className="text-sm text-muted">Вставьте ссылку на запись трансляции. Clip Farm скачает её частями и найдёт моменты по звуку и клипам.</p>
            <input autoFocus className={inputCls} placeholder="https://www.twitch.tv/videos/1234567890" value={vodUrl} onChange={(e) => setVodUrl(e.target.value)} />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setVodOpen(false)}>
                Отмена
              </Button>
              <Button type="submit" variant="primary" loading={act.vod.isPending} disabled={!vodUrl.trim()}>
                Скачать
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </Card>
  );
}
