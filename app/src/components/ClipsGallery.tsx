import { SaveVideoButton } from "./SaveVideoButton";
import { CalendarClock, Captions, Clapperboard, Film, Rocket, Save, Send, Trash2, Upload, Wand2, X } from "lucide-react";
import { useMemo, useRef, useState, type DragEvent } from "react";
import { mediaUrl } from "../lib/api";
import { duration } from "../lib/format";
import { useAccounts, useClipActions, useClipsLive, useImportClip } from "../lib/hooks";
import { useRenderActions } from "../studio/hooks";
import { errText, useToast } from "../lib/toast";
import type { Account, Clip, ClipStatus } from "../lib/types";
import { TikTokIcon } from "./icons";
import { PublicationLine } from "./PublicationChip";
import { Badge, Button, Card, Info, Modal, Spinner, cn, inputCls, type Tone } from "./ui";

const CLIP_STATUS: Record<ClipStatus, { label: string; tone: Tone }> = {
  candidate: { label: "монтируется", tone: "gray" },
  rendered: { label: "готов", tone: "violet" },
  pending_publish: { label: "в очереди", tone: "amber" },
  published: { label: "опубликован", tone: "green" },
  error: { label: "ошибка", tone: "red" },
};

type Filter = "all" | "rendered" | "pending_publish" | "published" | "error";
const FILTERS: [Filter, string][] = [
  ["all", "Все"],
  ["rendered", "Готовы"],
  ["pending_publish", "В очереди"],
  ["published", "Опубликованы"],
  ["error", "Ошибки"],
];

const CAPTION_LIMIT = 2200;

function caption(title: string, description: string, tags: string[]) {
  const t = tags.filter(Boolean).map((h) => "#" + h.replace(/^#/, "")).join(" ");
  return [title.trim(), description.trim(), t].filter(Boolean).join("\n\n");
}

function parseTags(raw: string): string[] {
  return raw
    .split(/[\s,]+/)
    .map((x) => x.replace(/^#/, "").trim())
    .filter(Boolean);
}

function ClipThumb({ c, className }: { c: Clip; className?: string }) {
  const [hot, setHot] = useState(false);
  const playable = c.render_status !== "queued" && c.render_status !== "rendering";
  return (
    <div
      className={cn("relative aspect-[9/16] overflow-hidden rounded-xl bg-bg", className)}
      onMouseEnter={() => setHot(true)}
      onMouseLeave={() => setHot(false)}
    >
      {c.has_thumbnail ? (
        <img src={mediaUrl(`/api/clips/${c.id}/thumbnail`, c.id)} alt="" className="h-full w-full object-cover" loading="lazy" />
      ) : (
        <div className="flex h-full items-center justify-center text-muted">
          <Film className="h-8 w-8" />
        </div>
      )}
      {hot && playable && (
        <video src={mediaUrl(`/api/clips/${c.id}/video`, c.rendered_at ?? c.id)} muted autoPlay loop playsInline className="absolute inset-0 h-full w-full object-cover" />
      )}
      {c.origin === "marker" && (
        <span className="absolute left-2 top-2 rounded-md bg-orange-600/90 px-1.5 py-0.5 text-[10px] font-bold">📍 ОТМЕТКА</span>
      )}
      <div className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/80 to-transparent" />
      {c.duration_s != null && (
        <span className="absolute bottom-2 right-2 rounded-md bg-black/70 px-1.5 py-0.5 text-[11px] font-medium">{duration(c.duration_s)}</span>
      )}
      {(c.render_status === "queued" || c.render_status === "rendering") && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/60 backdrop-blur-[1px]">
          <Wand2 className="h-6 w-6 animate-pulse text-accent-2" />
          <span className="text-xs font-medium">{c.render_status === "queued" ? "В очереди монтажа" : `Монтаж ${Math.round((c.render_progress ?? 0) * 100)}%`}</span>
          {c.render_status === "rendering" && (
            <div className="h-1 w-3/4 overflow-hidden rounded-full bg-white/20">
              <div className="h-full bg-accent-2 transition-all" style={{ width: `${(c.render_progress ?? 0) * 100}%` }} />
            </div>
          )}
        </div>
      )}
      {c.render_status === "error" && (
        <span className="absolute inset-x-2 top-2 rounded-md bg-red-500/90 px-1.5 py-0.5 text-center text-[11px] font-medium">Ошибка монтажа</span>
      )}
      {c.score > 0 && (
        <span className="absolute left-2 top-2 rounded-md bg-accent/90 px-1.5 py-0.5 text-[11px] font-bold" title="Оценка вирусности">
          🔥 {Math.round(c.score)}
        </span>
      )}
    </div>
  );
}

function RenderControls({ clip }: { clip: Clip }) {
  const { render, cancel, subtitles } = useRenderActions();
  const toast = useToast();
  const busy = clip.render_status === "queued" || clip.render_status === "rendering";
  return (
    <div className="space-y-2 rounded-xl bg-bg p-3">
      <div className="flex items-center justify-between text-xs">
        <span className="font-medium">Монтаж</span>
        <span className="text-muted">
          {clip.render_status === "done" && clip.rendered_at
            ? `готов ${new Date(clip.rendered_at).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}`
            : clip.render_status === "queued"
              ? "в очереди"
              : clip.render_status === "rendering"
                ? `${Math.round((clip.render_progress ?? 0) * 100)}%`
                : clip.render_status === "error"
                  ? "ошибка"
                  : "исходник"}
        </span>
      </div>
      {clip.render_status === "rendering" && (
        <div className="h-1 overflow-hidden rounded-full bg-line">
          <div className="h-full bg-accent-2 transition-all" style={{ width: `${(clip.render_progress ?? 0) * 100}%` }} />
        </div>
      )}
      {clip.render_error && clip.render_status === "error" && <div className="max-h-20 overflow-y-auto text-[11px] text-red-300">{clip.render_error}</div>}
      {clip.render_notes?.map((n) => (
        <div key={n} className="text-[11px] text-amber-200">
          {n}
        </div>
      ))}
      {busy ? (
        <Button variant="ghost" className="w-full" onClick={() => cancel.mutate(clip.id)}>
          <X className="h-4 w-4" /> Отменить
        </Button>
      ) : (
        <Button
          className="w-full"
          disabled={!clip.has_source && !clip.has_video}
          loading={render.isPending}
          onClick={() =>
            render.mutate(clip.id, {
              onSuccess: () => toast({ kind: "info", title: "Ролик в очереди монтажа", text: "Оформление — из Студии стримера." }),
              onError: (e) => toast({ kind: "error", title: "Не получилось", text: errText(e) }),
            })
          }
        >
          <Wand2 className="h-4 w-4" /> {clip.render_status === "done" ? "Перемонтировать" : "Смонтировать"}
        </Button>
      )}
      {!busy && (clip.has_source || clip.has_video) && (
        <Button
          variant={clip.subtitles ? "ghost" : "primary"}
          className="w-full"
          loading={subtitles.isPending}
          onClick={() =>
            subtitles.mutate(
              { id: clip.id, enabled: !clip.subtitles },
              {
                onSuccess: () =>
                  toast({
                    kind: "info",
                    title: clip.subtitles ? "Субтитры убираются" : "💬 Делаю субтитры",
                    text: clip.subtitles
                      ? "Ролик перемонтируется без них."
                      : clip.has_words
                        ? "Речь уже распознана — перемонтирую."
                        : "Распознаю речь (Whisper Large v3) и перемонтирую ролик.",
                  }),
                onError: (e) => toast({ kind: "error", title: "Не получилось", text: errText(e) }),
              },
            )
          }
        >
          <Captions className="h-4 w-4" /> {clip.subtitles ? "Убрать субтитры" : "Применить субтитры"}
        </Button>
      )}
    </div>
  );
}

function ClipEditor({ clip, accounts, linkedIds, onClose }: { clip: Clip; accounts: Account[]; linkedIds: number[]; onClose: () => void }) {
  const { update, remove, publish, unschedule } = useClipActions();
  const toast = useToast();
  const [title, setTitle] = useState(clip.title);
  const [description, setDescription] = useState(clip.description);
  const [tags, setTags] = useState(clip.hashtags.join(" "));
  const [selected, setSelected] = useState<number[]>(linkedIds.length ? linkedIds : accounts.map((a) => a.id));
  const [at, setAt] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const dirty = title !== clip.title || description !== clip.description || parseTags(tags).join(" ") !== clip.hashtags.join(" ");
  const cap = caption(title, description, parseTags(tags));
  const accName = (id: number) => accounts.find((a) => a.id === id)?.display_name;
  const active = clip.publications.some((p) => ["scheduled", "uploading", "processing"].includes(p.status));
  const tooLong = accounts
    .filter((a) => selected.includes(a.id))
    .find((a) => a.creator_info.max_video_post_duration_sec && clip.duration_s && clip.duration_s > a.creator_info.max_video_post_duration_sec);

  const save = async () => {
    await update.mutateAsync({ id: clip.id, data: { title, description, hashtags: parseTags(tags) } });
  };

  const doPublish = async (when: "now" | "queue" | "at") => {
    try {
      if (dirty) await save();
      await publish.mutateAsync({
        id: clip.id,
        data: { account_ids: selected, when, at: when === "at" ? new Date(at).toISOString() : null },
      });
      toast({
        kind: "success",
        title: when === "now" ? "Публикуем прямо сейчас" : "Ролик в очереди",
        text: when === "now" ? "Прогресс виден на карточке и во вкладке «Публикации»." : "Время подобрано по расписанию стримера.",
      });
    } catch (e) {
      toast({ kind: "error", title: "Не удалось поставить в очередь", text: errText(e) });
    }
  };

  return (
    <Modal title={clip.title || `Ролик #${clip.id}`} onClose={onClose} wide>
      <div className="grid grid-cols-1 gap-6 md:grid-cols-[300px_1fr]">
        <div className="space-y-3">
          {clip.has_video ? (
            <video
              key={clip.id}
              src={mediaUrl(`/api/clips/${clip.id}/video`)}
              poster={clip.has_thumbnail ? mediaUrl(`/api/clips/${clip.id}/thumbnail`, clip.id) : undefined}
              controls
              playsInline
              className="aspect-[9/16] w-full rounded-xl bg-black object-contain"
            />
          ) : (
            <ClipThumb c={clip} />
          )}
          {clip.has_video && clip.render_status !== "rendering" && (
            <SaveVideoButton clipId={clip.id} title={clip.title} version={clip.rendered_at} />
          )}
          <div className="flex flex-wrap gap-2 text-xs text-muted">
            <Badge tone={CLIP_STATUS[clip.status].tone}>{CLIP_STATUS[clip.status].label}</Badge>
            {clip.width && clip.height && <span>{clip.width}×{clip.height}</span>}
            {clip.size_bytes && <span>{(clip.size_bytes / 1024 / 1024).toFixed(1)} МБ</span>}
            {clip.origin === "import" && <span>импортирован</span>}
          </div>
          <RenderControls clip={clip} />
          {clip.width && clip.height && clip.width > clip.height && clip.render_status !== "queued" && clip.render_status !== "rendering" && (
            <div className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-200">Горизонтальное видео — в Shorts/TikTok лучше 9:16.</div>
          )}
        </div>

        <div className="space-y-4">
          <label className="block space-y-1.5">
            <span className="flex items-center justify-between text-sm text-slate-300">
              Заголовок <span className="text-xs text-muted">{title.length}/200</span>
            </span>
            <input className={inputCls} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder="Цепляющий заголовок" />
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm text-slate-300">Описание</span>
            <textarea className={cn(inputCls, "min-h-20 resize-y")} value={description} maxLength={2000} onChange={(e) => setDescription(e.target.value)} />
          </label>
          <label className="block space-y-1.5">
            <span className="flex items-center gap-1.5 text-sm text-slate-300">
              Хэштеги <Info text="Через пробел или запятую, # не обязателен. TikTok сам делает их кликабельными." />
            </span>
            <input className={inputCls} value={tags} onChange={(e) => setTags(e.target.value)} placeholder="twitch стрим смешное" />
          </label>
          <div className="rounded-xl border border-line bg-bg p-3">
            <div className="mb-1 flex justify-between text-xs text-muted">
              <span>Подпись в TikTok</span>
              <span className={cap.length > CAPTION_LIMIT ? "text-red-400" : ""}>
                {cap.length}/{CAPTION_LIMIT}
              </span>
            </div>
            <div className="max-h-28 select-text overflow-y-auto whitespace-pre-wrap text-sm">{cap || <span className="text-muted">пусто</span>}</div>
          </div>
          {dirty && (
            <Button onClick={() => save().then(() => toast({ kind: "success", title: "Сохранено" }))} loading={update.isPending}>
              <Save className="h-4 w-4" /> Сохранить текст
            </Button>
          )}

          <div className="space-y-2 border-t border-line pt-4">
            <div className="text-sm font-medium">Куда публиковать</div>
            {accounts.length === 0 ? (
              <p className="text-sm text-muted">Нет подключённых аккаунтов — добавьте TikTok в разделе «Аккаунты».</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {accounts.map((a) => {
                  const on = selected.includes(a.id);
                  return (
                    <button
                      key={a.id}
                      onClick={() => setSelected(on ? selected.filter((x) => x !== a.id) : [...selected, a.id])}
                      className={cn(
                        "flex items-center gap-2 rounded-xl border px-3 py-1.5 text-sm transition",
                        on ? "border-accent bg-accent/15 text-white" : "border-line text-muted hover:text-white",
                        a.status !== "ok" && "opacity-50",
                      )}
                      disabled={a.status !== "ok"}
                    >
                      <TikTokIcon className="h-4 w-4" />
                      {a.display_name}
                      {a.settings.post_mode === "inbox" && <span className="text-xs text-muted">(черновик)</span>}
                    </button>
                  );
                })}
              </div>
            )}
            {tooLong && <p className="text-xs text-red-300">Ролик длиннее разрешённого для {tooLong.display_name}.</p>}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" onClick={() => doPublish("now")} loading={publish.isPending} disabled={!selected.length || !clip.has_video}>
              <Rocket className="h-4 w-4" /> Опубликовать сейчас
            </Button>
            <Button onClick={() => doPublish("queue")} disabled={!selected.length || !clip.has_video}>
              <Send className="h-4 w-4" /> В очередь
            </Button>
            <div className="flex items-center gap-1">
              <input type="datetime-local" className={cn(inputCls, "w-auto py-1.5")} value={at} onChange={(e) => setAt(e.target.value)} />
              <Button onClick={() => doPublish("at")} disabled={!at || !selected.length}>
                <CalendarClock className="h-4 w-4" />
              </Button>
            </div>
            {active && (
              <Button variant="ghost" onClick={() => unschedule.mutate(clip.id)}>
                <X className="h-4 w-4" /> Снять с очереди
              </Button>
            )}
          </div>

          {clip.publications.length > 0 && (
            <div className="space-y-2 rounded-xl bg-bg p-3">
              <div className="text-xs font-medium uppercase tracking-wide text-muted">Публикации</div>
              {clip.publications.map((p) => (
                <div key={p.id} className="space-y-1">
                  <PublicationLine p={p} accountName={accName(p.account_id)} />
                  {p.error && p.status !== "published" && <div className="text-xs text-red-300">{p.error}</div>}
                  {p.note && p.status === "published" && <div className="text-xs text-muted">{p.note}</div>}
                </div>
              ))}
            </div>
          )}

          <div className="flex justify-end border-t border-line pt-4">
            {confirmDelete ? (
              <div className="flex gap-2">
                <Button variant="ghost" onClick={() => setConfirmDelete(false)}>Отмена</Button>
                <Button
                  variant="danger"
                  loading={remove.isPending}
                  onClick={() =>
                    remove.mutate(clip.id, {
                      onSuccess: onClose,
                      onError: (e) => toast({ kind: "error", title: "Не удалено", text: errText(e) }),
                    })
                  }
                >
                  Удалить ролик и файл
                </Button>
              </div>
            ) : (
              <Button variant="ghost" onClick={() => setConfirmDelete(true)}>
                <Trash2 className="h-4 w-4" /> Удалить
              </Button>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}

export function ClipsGallery({ streamerId, linkedAccountIds }: { streamerId: number; linkedAccountIds: number[] }) {
  const { data, isLoading } = useClipsLive(streamerId);
  const accounts = useAccounts();
  const imp = useImportClip(streamerId);
  const toast = useToast();
  const [filter, setFilter] = useState<Filter>("all");
  const [openId, setOpenId] = useState<number | null>(null);
  const [drag, setDrag] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const clips = useMemo(() => (data ?? []).filter((c) => filter === "all" || c.status === filter), [data, filter]);
  const counts = useMemo(() => {
    const m: Record<string, number> = { all: data?.length ?? 0 };
    for (const c of data ?? []) m[c.status] = (m[c.status] ?? 0) + 1;
    return m;
  }, [data]);
  const open = data?.find((c) => c.id === openId);

  const upload = async (files: FileList | File[]) => {
    for (const f of Array.from(files)) {
      try {
        const c = await imp.mutateAsync(f);
        toast({ kind: "success", title: "Ролик добавлен", text: c.title || f.name, action: { label: "Открыть", onClick: () => setOpenId(c.id) } });
      } catch (e) {
        toast({ kind: "error", title: `Не удалось добавить ${f.name}`, text: errText(e) });
      }
    }
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDrag(false);
    if (e.dataTransfer.files.length) upload(e.dataTransfer.files);
  };

  return (
    <Card
      className={cn("relative transition", drag && "border-accent ring-2 ring-accent/40")}
    >
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={onDrop}
      >
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <Clapperboard className="h-5 w-5 text-accent-2" /> Ролики <span className="text-muted">({counts.all})</span>
          </h2>
          <div className="flex flex-1 flex-wrap gap-1">
            {FILTERS.map(([f, label]) => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                className={cn(
                  "rounded-lg px-2.5 py-1 text-xs transition",
                  filter === f ? "bg-panel-2 text-white ring-1 ring-line" : "text-muted hover:text-white",
                )}
              >
                {label}
                {counts[f] ? <span className="ml-1 text-muted">{counts[f]}</span> : null}
              </button>
            ))}
          </div>
          <input ref={fileRef} type="file" accept="video/mp4,video/quicktime,video/webm" multiple hidden onChange={(e) => e.target.files && upload(e.target.files)} />
          <Button onClick={() => fileRef.current?.click()} loading={imp.isPending}>
            <Upload className="h-4 w-4" /> Добавить видео
          </Button>
        </div>

        {isLoading ? (
          <Spinner />
        ) : !data?.length ? (
          <button
            onClick={() => fileRef.current?.click()}
            className="flex w-full flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-line py-12 text-center text-muted transition hover:border-accent hover:text-slate-200"
          >
            <Upload className="h-8 w-8" />
            <span className="font-medium">Перетащите сюда готовые вертикальные ролики</span>
            <span className="text-sm">или нажмите, чтобы выбрать файлы (MP4, MOV, WebM). Нарезка из записей появится на этапах 3–4.</span>
          </button>
        ) : clips.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted">В этой категории пусто.</p>
        ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
            {clips.map((c) => {
              const active = c.publications.filter((p) => p.status !== "cancelled");
              const last = active[active.length - 1];
              return (
                <button key={c.id} onClick={() => setOpenId(c.id)} className="group flex flex-col items-stretch gap-2 self-start text-left">
                  <ClipThumb c={c} className="ring-1 ring-line transition group-hover:ring-2 group-hover:ring-accent" />
                  <div className="line-clamp-2 text-sm font-medium leading-snug">{c.title || <span className="text-muted">Без заголовка</span>}</div>
                  {last ? <PublicationLine p={last} /> : <Badge tone={CLIP_STATUS[c.status].tone}>{CLIP_STATUS[c.status].label}</Badge>}
                </button>
              );
            })}
          </div>
        )}
      </div>
      {drag && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-2xl bg-accent/10 text-lg font-semibold text-accent-2">
          Отпустите, чтобы добавить
        </div>
      )}
      {open && <ClipEditor clip={open} accounts={accounts.data ?? []} linkedIds={linkedAccountIds} onClose={() => setOpenId(null)} />}
    </Card>
  );
}
