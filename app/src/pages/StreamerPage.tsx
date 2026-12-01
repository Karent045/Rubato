import { ChevronRight, Film, Radio, Send, Sparkles, Trash2 } from "lucide-react";

const LAYOUT_NAMES = { webcam_top: "Вебка сверху", blur_center: "Размытый фон", crop: "Кроп" } as const;
import { useEffect, useState, type ReactNode } from "react";
import { ClipsGallery } from "../components/ClipsGallery";
import { LiveBlock, StreamsList } from "../components/RecordingPanel";
import { TikTokIcon } from "../components/icons";
import { ProcessesPanel } from "../components/ProcessesPanel";
import { HealthBadge, StageBadge, STAGE_TITLES } from "../components/status";
import { Avatar, Badge, Button, Card, ErrorBox, Info, Row, Spinner, Toggle, cn, inputBase } from "../components/ui";
import { openExternal } from "../lib/api";
import { relativeTime } from "../lib/format";
import { useAccounts, useDeleteStreamer, useSetStreamerAccounts, useStreamer, useUpdateStreamer } from "../lib/hooks";
import { errText, useToast } from "../lib/toast";
import type { EditSettings, PublishSettings, StageStatus, StreamerOverview, StreamerUpdate } from "../lib/types";

/** Числовое поле, которое отправляет PATCH только при потере фокуса / Enter. */
function NumberInput({ value, min, max, onCommit, className }: { value: number; min: number; max: number; onCommit: (v: number) => void; className?: string }) {
  const [v, setV] = useState(String(value));
  useEffect(() => setV(String(value)), [value]);
  const commit = () => {
    const n = Math.min(max, Math.max(min, Number(v)));
    if (!Number.isFinite(n)) return setV(String(value));
    setV(String(n));
    if (n !== value) onCommit(n);
  };
  return (
    <input
      type="number"
      min={min}
      max={max}
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      className={cn(inputBase, className ?? "w-24", "py-1 text-right")}
    />
  );
}

const selectCls = cn(inputBase, "py-1");

function StageColumn({
  icon,
  stage,
  enabled,
  onToggle,
  children,
}: {
  icon: ReactNode;
  stage: StageStatus;
  enabled: boolean;
  onToggle: (v: boolean) => void;
  children: ReactNode;
}) {
  return (
    <Card className="flex flex-col">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2 font-semibold">
          <span className="text-accent-2">{icon}</span>
          {STAGE_TITLES[stage.kind]}
          <StageBadge kind={stage.kind} state={stage.state} />
        </div>
        <Toggle checked={enabled} onChange={onToggle} label={`${STAGE_TITLES[stage.kind]} вкл/выкл`} />
      </div>
      {stage.detail && stage.state === "error" && (
        <div className="mb-2 rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-300">{stage.detail}</div>
      )}
      <div className="divide-y divide-line/60">
        <Row label="Отметка задачи" hint="Когда задача этого этапа запускалась в последний раз.">
          {relativeTime(stage.task?.last_run_at)}
        </Row>
        {children}
      </div>
    </Card>
  );
}

function AccountsPicker({ streamerId, linked }: { streamerId: number; linked: number[] }) {
  const accounts = useAccounts();
  const setAcc = useSetStreamerAccounts(streamerId);
  const toast = useToast();
  if (!accounts.data?.length) {
    return <span className="text-muted">нет подключённых</span>;
  }
  return (
    <span className="flex flex-wrap justify-end gap-1.5">
      {accounts.data.map((a) => {
        const on = linked.includes(a.id);
        return (
          <button
            key={a.id}
            title={on ? "Отвязать" : "Привязать"}
            onClick={() =>
              setAcc.mutate(on ? linked.filter((x) => x !== a.id) : [...linked, a.id], {
                onError: (e) => toast({ kind: "error", title: "Не сохранено", text: errText(e) }),
              })
            }
            className={cn(
              "flex items-center gap-1.5 rounded-lg border px-2 py-1 text-xs transition",
              on ? "border-accent bg-accent/15 text-white" : "border-line text-muted hover:text-white",
              a.status !== "ok" && "border-red-500/40",
            )}
          >
            <TikTokIcon className="h-3 w-3" />
            {a.display_name}
          </button>
        );
      })}
    </span>
  );
}

function Body({ o, onDeleted, onStudio, onTimeline }: { o: StreamerOverview; onDeleted: () => void; onStudio: () => void; onTimeline: (s: string) => void }) {
  const s = o.streamer;
  const update = useUpdateStreamer(s.id);
  const del = useDeleteStreamer();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const patch = (d: StreamerUpdate) => update.mutate(d);
  const patchEdit = (d: Partial<EditSettings>) => patch({ edit_settings: d });
  const patchPub = (d: Partial<PublishSettings>) => patch({ publish_settings: d });
  const stage = (k: "record" | "edit" | "publish") => o.stages.find((x) => x.kind === k)!;
  const es = s.edit_settings;
  const ps = s.publish_settings;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-4">
        <Avatar name={s.display_name} url={s.avatar_url} size={56} />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-2xl font-semibold">{s.display_name}</h1>
          <button className="text-sm text-muted hover:text-accent-2" onClick={() => openExternal(`https://twitch.tv/${s.login}`)}>
            twitch.tv/{s.login}
          </button>
        </div>
        <div className="flex items-center gap-2 text-sm text-muted">
          Стример включён
          <Toggle checked={s.enabled} onChange={(v) => patch({ enabled: v })} label="Стример включён" />
        </div>
      </div>

      <HealthBadge problems={o.problems} />
      <ErrorBox error={update.error} />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* ЗАПИСЬ */}
        <StageColumn icon={<Radio className="h-5 w-5" />} stage={stage("record")} enabled={s.record_enabled} onToggle={(v) => patch({ record_enabled: v })}>
          <LiveBlock streamerId={s.id} />
          <Row label="Где пишется" hint="«На ПК» — постоянное хранение. «Резервная» — автоудаление кусков через заданный срок.">
            <select className={selectCls} value={s.record_mode} onChange={(e) => patch({ record_mode: e.target.value as "pc" | "backup" })}>
              <option value="pc">На ПК</option>
              <option value="backup">Резервная на ПК</option>
            </select>
          </Row>
          <Row label="Каналы" hint="Twitch-канал, который отслеживается. Онлайн проверяется через Helix/EventSub + опрос раз в 60 с.">
            twitch/{s.login}
          </Row>
          <Row label="Последний кусок" hint="Записи режутся на куски по 10–15 минут, чтобы монтаж начинался ещё до конца стрима.">
            {relativeTime(o.stats.last_recording_at)}
          </Row>
          <Row label="Всего кусков">{o.stats.recordings}</Row>
          {s.record_mode === "backup" && (
            <Row label="Хранить, ч" hint="Через сколько часов удалять резервную запись. По умолчанию 24.">
              <NumberInput value={s.backup_retention_hours} min={1} max={720} onCommit={(v) => patch({ backup_retention_hours: v })} />
            </Row>
          )}
          <Row label="Выкл. вместе с монтажом" hint="Если монтаж выключен, запись тоже не ведётся — экономит диск.">
            <Toggle checked={s.stop_record_with_edit} onChange={(v) => patch({ stop_record_with_edit: v })} />
          </Row>
        </StageColumn>

        {/* МОНТАЖ */}
        <StageColumn icon={<Film className="h-5 w-5" />} stage={stage("edit")} enabled={s.edit_enabled} onToggle={(v) => patch({ edit_enabled: v })}>
          <Row label="Создано роликов">{o.stats.clips_total}</Row>
          <Row label="Последний">{relativeTime(o.stats.last_clip_at)}</Row>
          <Row label="Lock" hint="Защита от одновременного монтажа одного стримера в два потока.">
            {stage("edit").task?.locked_by ? <Badge tone="blue">{stage("edit").task!.locked_by}</Badge> : <span className="text-muted">свободен</span>}
          </Row>
          <Row label="Следующий запуск">{relativeTime(stage("edit").task?.next_run_at)}</Row>
          <Row label="Ждут публикации">{o.stats.clips_pending}</Row>
          <div className="py-3">
            <button
              onClick={onStudio}
              className="group flex w-full items-center gap-3 rounded-2xl bg-gradient-to-r from-accent/25 to-fuchsia-500/15 p-3 text-left ring-1 ring-accent/30 transition hover:ring-accent"
            >
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent">
                <Sparkles className="h-5 w-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">Студия оформления</span>
                <span className="block truncate text-xs text-muted">
                  {LAYOUT_NAMES[es.template]} · стиль текста · {es.banner_enabled ? "с баннером" : "без баннера"}
                </span>
              </span>
              <ChevronRight className="h-5 w-5 text-muted transition group-hover:translate-x-0.5" />
            </button>
          </div>
          <Row label="Мин. оценка" hint="Моменты с оценкой «вирусности» ниже порога (0–100) не попадают в ролики.">
            <NumberInput value={es.min_score} min={0} max={100} onCommit={(v) => patchEdit({ min_score: v })} />
          </Row>
          <Row label="!clip в чате" hint="Сколько разных зрителей за 30 с должны написать !clip или !клип, чтобы появился ролик. 0 — выключено.">
            <NumberInput value={es.chat_clip_min} min={0} max={50} onCommit={(v) => patchEdit({ chat_clip_min: v })} />
          </Row>
          <Row label="Роликов в час эфира" hint="Из каждого часа берутся лучшие моменты, сколько указано. Длинные стримы режутся целиком, а не только начало.">
            <NumberInput value={es.clips_per_hour} min={1} max={60} onCommit={(v) => patchEdit({ clips_per_hour: v })} />
          </Row>
          <Row label="Не оставлять пустых кусков" hint="Если в 10-минутном куске нет явных пиков, всё равно взять лучший момент (если он хоть чем-то выделяется).">
            <Toggle checked={es.guarantee_clip} onChange={(v) => patchEdit({ guarantee_clip: v })} label="Не оставлять пустых кусков" />
          </Row>
          <Row label="Язык" hint="Язык распознавания речи и генерируемых заголовков.">
            <select className={selectCls} value={es.language} onChange={(e) => patchEdit({ language: e.target.value })}>
              <option value="ru">Русский</option>
              <option value="en">English</option>
              <option value="uk">Українська</option>
              <option value="de">Deutsch</option>
              <option value="es">Español</option>
            </select>
          </Row>
        </StageColumn>

        {/* ПУБЛИКАЦИЯ */}
        <StageColumn icon={<Send className="h-5 w-5" />} stage={stage("publish")} enabled={s.publish_enabled} onToggle={(v) => patch({ publish_enabled: v })}>
          <Row label="Аккаунты" hint="Нажмите на аккаунт, чтобы привязать или отвязать. Новые аккаунты подключаются в разделе «Аккаунты».">
            <AccountsPicker streamerId={s.id} linked={s.account_ids} />
          </Row>
          <Row label="Одобрение" hint="«Вручную» — ролик ждёт, пока вы не нажмёте «Опубликовать» или «В очередь». «Авто» — каждый готовый ролик сам встаёт в очередь по расписанию.">
            <select className={selectCls} value={ps.approval} onChange={(e) => patchPub({ approval: e.target.value as "manual" | "auto" })}>
              <option value="manual">Вручную</option>
              <option value="auto">Авто</option>
            </select>
          </Row>
          <Row label="Роликов в день" hint="Максимум публикаций в сутки на каждую платформу.">
            <NumberInput value={ps.per_day} min={1} max={50} onCommit={(v) => patchPub({ per_day: v })} />
          </Row>
          <Row label="Интервал, мин" hint="Минимальный промежуток между публикациями.">
            <NumberInput value={ps.min_interval_min} min={10} max={1440} onCommit={(v) => patchPub({ min_interval_min: v })} />
          </Row>
          <Row label="Случайный сдвиг, мин" hint="Время публикации сдвигается случайно в пределах ±N минут, чтобы выглядеть естественно.">
            <NumberInput value={ps.jitter_min} min={0} max={240} onCommit={(v) => patchPub({ jitter_min: v })} />
          </Row>
          <Row label="Тихие часы" hint="В этот промежуток (локальное время) ничего не публикуется.">
            <span className="flex items-center gap-1">
              <NumberInput className="w-16" value={ps.quiet_from} min={0} max={23} onCommit={(v) => patchPub({ quiet_from: v })} />
              –
              <NumberInput className="w-16" value={ps.quiet_to} min={0} max={23} onCommit={(v) => patchPub({ quiet_to: v })} />
            </span>
          </Row>
          <Row label="В очереди">{o.stats.clips_pending}</Row>
          <Row label="Опубликовано">{o.stats.clips_published}</Row>
        </StageColumn>
      </div>

      <StreamsList streamerId={s.id} onOpen={onTimeline} />
      <ClipsGallery streamerId={s.id} linkedAccountIds={s.account_ids} />
      <ProcessesPanel />

      <Card className="flex items-center justify-between border-red-500/20">
        <div>
          <div className="flex items-center gap-1.5 font-medium">
            Удалить стримера <Info text="Удаляются настройки, задачи и список роликов. Файлы записей и роликов на диске остаются." />
          </div>
          <div className="text-sm text-muted">Действие необратимо.</div>
        </div>
        {confirmDelete ? (
          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => setConfirmDelete(false)}>Отмена</Button>
            <Button variant="danger" loading={del.isPending} onClick={() => del.mutate(s.id, { onSuccess: onDeleted })}>
              <Trash2 className="h-4 w-4" /> Да, удалить
            </Button>
          </div>
        ) : (
          <Button variant="danger" onClick={() => setConfirmDelete(true)}>
            <Trash2 className="h-4 w-4" /> Удалить
          </Button>
        )}
      </Card>
      <ErrorBox error={del.error} />
    </div>
  );
}

export function StreamerPage({ id, onDeleted, onStudio, onTimeline }: { id: number; onDeleted: () => void; onStudio: () => void; onTimeline: (s: string) => void }) {
  const { data, error, isLoading } = useStreamer(id);
  if (isLoading) return <Spinner className="mx-auto mt-20 h-8 w-8" />;
  if (error || !data) return <ErrorBox error={error ?? "Стример не найден"} />;
  return <Body o={data} onDeleted={onDeleted} onStudio={onStudio} onTimeline={onTimeline} />;
}
