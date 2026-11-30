import { CheckCircle2, Copy, ExternalLink, Link2, Loader2, RefreshCw, ShieldAlert, Trash2, Youtube, Instagram } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { TikTokIcon } from "../components/icons";
import { Avatar, Badge, Button, Card, ErrorBox, Info, Spinner, Toggle, cn, inputBase, inputCls } from "../components/ui";
import { api, isTauri, openExternal } from "../lib/api";
import { relativeTime } from "../lib/format";
import { useAccountActions, useAccounts, useSecrets, useTikTokSetup } from "../lib/hooks";
import { errText, useToast } from "../lib/toast";
import type { Account, PrivacyLevel } from "../lib/types";
import { SecretRow } from "./SettingsPage";
import { useQueryClient } from "@tanstack/react-query";

export const PRIVACY_LABEL: Record<PrivacyLevel, string> = {
  PUBLIC_TO_EVERYONE: "Все",
  MUTUAL_FOLLOW_FRIENDS: "Друзья",
  FOLLOWER_OF_CREATOR: "Подписчики",
  SELF_ONLY: "Только я",
};

function CopyField({ value }: { value: string }) {
  const [ok, setOk] = useState(false);
  return (
    <div className="flex items-center gap-2 rounded-xl border border-line bg-bg px-3 py-2 font-mono text-sm">
      <span className="flex-1 select-text truncate">{value}</span>
      <button
        className="text-muted hover:text-white"
        onClick={() => {
          navigator.clipboard.writeText(value);
          setOk(true);
          setTimeout(() => setOk(false), 1500);
        }}
        title="Копировать"
      >
        {ok ? <CheckCircle2 className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
      </button>
    </div>
  );
}

function Step({ n, title, children, done }: { n: number; title: string; children?: React.ReactNode; done?: boolean }) {
  return (
    <div className="flex gap-3">
      <div
        className={cn(
          "flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold",
          done ? "bg-emerald-500/20 text-emerald-300" : "bg-accent/20 text-accent-2",
        )}
      >
        {done ? "✓" : n}
      </div>
      <div className="min-w-0 flex-1 space-y-2 pb-1">
        <div className="font-medium">{title}</div>
        {children && <div className="space-y-2 text-sm text-muted">{children}</div>}
      </div>
    </div>
  );
}

function TikTokSetup({ hasAccounts }: { hasAccounts: boolean }) {
  const setup = useTikTokSetup();
  const secrets = useSecrets();
  const qc = useQueryClient();
  const toast = useToast();
  const [waiting, setWaiting] = useState(false);
  const [pasted, setPasted] = useState("");
  const [open, setOpen] = useState(!hasAccounts);
  const stopRef = useRef(false);
  useEffect(() => () => void (stopRef.current = true), []);

  const keySet = secrets.data?.secrets.tiktok_client_key && secrets.data?.secrets.tiktok_client_secret;
  const showSteps = open || (secrets.data !== undefined && !keySet);

  const connect = async () => {
    try {
      const flow = await api.connectTikTok();
      await openExternal(flow.auth_url);
      setWaiting(true);
      stopRef.current = false;
      const started = Date.now();
      while (!stopRef.current && Date.now() - started < 15 * 60_000) {
        await new Promise((r) => setTimeout(r, 1500));
        const st = await api.oauthFlow(flow.flow_id).catch(() => null);
        if (!st || st.status === "pending") continue;
        if (st.status === "done") {
          toast({ kind: "success", title: "TikTok подключён", text: "Привяжите аккаунт к стримеру в колонке «Публикация»." });
          qc.invalidateQueries({ queryKey: ["accounts"] });
          setOpen(false);
        } else toast({ kind: "error", title: "Не удалось подключить TikTok", text: st.error ?? "" });
        break;
      }
    } catch (e) {
      toast({ kind: "error", title: "Не удалось начать вход", text: errText(e) });
    } finally {
      setWaiting(false);
    }
  };

  return (
    <Card className="space-y-5">
      <div className="flex items-center gap-3">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-black ring-1 ring-line">
          <TikTokIcon className="h-6 w-6" />
        </div>
        <div className="flex-1">
          <div className="text-lg font-semibold">TikTok</div>
          <div className="text-sm text-muted">Content Posting API: публикация сразу в профиль или в черновики</div>
        </div>
        {hasAccounts && keySet && (
          <Button variant="ghost" onClick={() => setOpen(!open)}>
            {open ? "Скрыть инструкцию" : "Инструкция"}
          </Button>
        )}
        <Button variant="primary" onClick={connect} loading={waiting} disabled={!keySet}>
          <Link2 className="h-4 w-4" />
          {waiting ? "Ждём вход в браузере…" : hasAccounts ? "Добавить аккаунт" : "Подключить TikTok"}
        </Button>
      </div>

      {waiting && (
        <div className="flex items-center gap-2 rounded-xl bg-sky-500/10 px-3 py-2 text-sm text-sky-200">
          <Loader2 className="h-4 w-4 animate-spin" />
          В браузере открылась страница TikTok. Войдите и разрешите доступ — окно само обновится.
          <button className="ml-auto text-sky-300 hover:underline" onClick={() => (stopRef.current = true)}>
            Отмена
          </button>
        </div>
      )}
      {waiting && !isTauri() && (
        <form
          className="flex gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await api.completeTikTok(pasted);
              setPasted("");
            } catch (x) {
              toast({ kind: "error", title: "Адрес не подошёл", text: errText(x) });
            }
          }}
        >
          <input
            className={inputCls}
            placeholder="Сервер в облаке: после входа скопируйте сюда адрес из строки браузера (http://127.0.0.1…)"
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
          />
          <Button type="submit" disabled={!pasted.trim()}>
            Готово
          </Button>
        </form>
      )}

      {showSteps && (
        <div className="space-y-4 rounded-2xl border border-line bg-bg/50 p-5">
          <Step n={1} title="Создайте приложение TikTok">
            <p>
              Зайдите на{" "}
              <button className="text-accent-2 hover:underline" onClick={() => openExternal("https://developers.tiktok.com/apps")}>
                developers.tiktok.com → Manage apps <ExternalLink className="inline h-3 w-3" />
              </button>{" "}
              и создайте приложение (тип — Desktop). Это бесплатно.
            </p>
          </Step>
          <Step n={2} title="Добавьте продукты Login Kit и Content Posting API">
            <p>В Content Posting API включите «Direct Post». Разрешения (scopes):</p>
            <div className="flex flex-wrap gap-1.5">
              {(setup.data?.scopes ?? []).map((s) => (
                <Badge key={s} tone="violet">{s}</Badge>
              ))}
            </div>
          </Step>
          <Step n={3} title="В Login Kit → Desktop добавьте Redirect URI">
            <p>Скопируйте ровно эту строку (звёздочка — любой порт, приложение каждый раз выбирает свободный):</p>
            {setup.data && <CopyField value={setup.data.redirect_uri_pattern} />}
          </Step>
          <Step n={4} title="Вставьте ключи приложения" done={!!keySet}>
            {secrets.data && (
              <div className="space-y-3">
                <SecretRow name="tiktok_client_key" label="Client Key" isSet={secrets.data.secrets.tiktok_client_key} />
                <SecretRow name="tiktok_client_secret" label="Client Secret" isSet={secrets.data.secrets.tiktok_client_secret} />
              </div>
            )}
          </Step>
          <Step n={5} title="Нажмите «Подключить TikTok» и войдите в свой аккаунт" />
        </div>
      )}

      <div className="flex gap-3 rounded-xl border border-amber-500/20 bg-amber-500/5 p-4 text-sm text-amber-100/90">
        <ShieldAlert className="h-5 w-5 shrink-0 text-amber-400" />
        <div className="space-y-1">
          <div className="font-medium text-amber-200">Пока TikTok не проверил приложение — только приватные публикации</div>
          <div className="text-amber-100/70">
            Неаудированное приложение публикует ролики с видимостью «Только я», а сам аккаунт TikTok должен быть приватным; постить
            через приложение могут не больше 5 аккаунтов в сутки. Чтобы ролики сразу были публичными, подайте приложение на аудит
            в портале разработчика. До этого удобен режим «В черновики»: ролик придёт в TikTok, и вы опубликуете его в один тап.
          </div>
        </div>
      </div>
    </Card>
  );
}

function AccountCard({ a }: { a: Account }) {
  const { update, check, remove } = useAccountActions();
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  const set = (settings: Partial<Account["settings"]>) =>
    update.mutate({ id: a.id, settings }, { onError: (e) => toast({ kind: "error", title: "Не сохранено", text: errText(e) }) });
  const options = (a.creator_info.privacy_level_options ?? Object.keys(PRIVACY_LABEL)) as PrivacyLevel[];
  const direct = a.settings.post_mode === "direct";

  return (
    <Card className="space-y-4">
      <div className="flex items-center gap-3">
        <div className="relative">
          <Avatar name={a.display_name} url={a.avatar_url} size={48} />
          <span className="absolute -bottom-1 -right-1 rounded-full bg-black p-1 ring-2 ring-panel">
            <TikTokIcon className="h-3 w-3" />
          </span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">{a.display_name}</div>
          <div className="truncate text-sm text-muted">{a.username ? `@${a.username}` : a.external_id.slice(0, 12)}</div>
        </div>
        {a.status === "ok" ? <Badge tone="green">подключён</Badge> : <Badge tone="red">нужен вход</Badge>}
      </div>

      {a.last_error && a.status !== "ok" && <div className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-300">{a.last_error}</div>}

      <div className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded-xl bg-bg p-2">
          <div className="text-lg font-semibold">{a.published_24h}</div>
          <div className="text-xs text-muted">за 24 ч</div>
        </div>
        <div className="rounded-xl bg-bg p-2">
          <div className="text-lg font-semibold">{a.queued}</div>
          <div className="text-xs text-muted">в очереди</div>
        </div>
        <div className="rounded-xl bg-bg p-2">
          <div className="text-lg font-semibold">{a.creator_info.max_video_post_duration_sec ? `${Math.round(a.creator_info.max_video_post_duration_sec / 60)} мин` : "—"}</div>
          <div className="text-xs text-muted">макс. ролик</div>
        </div>
      </div>

      <div className="space-y-3 text-sm">
        <div className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-1.5 text-muted">
            Режим <Info text="«Сразу в профиль» — Direct Post, ролик публикуется автоматически. «В черновики» — ролик приходит в приложение TikTok, и вы нажимаете «Опубликовать» сами." />
          </span>
          <div className="flex rounded-xl bg-bg p-1">
            {(["direct", "inbox"] as const).map((m) => (
              <button
                key={m}
                onClick={() => set({ post_mode: m })}
                className={cn("whitespace-nowrap rounded-lg px-2.5 py-1 text-xs", a.settings.post_mode === m ? "bg-accent text-white" : "text-muted hover:text-white")}
              >
                {m === "direct" ? "В профиль" : "В черновики"}
              </button>
            ))}
          </div>
        </div>
        {direct && (
          <>
            <div className="flex items-center justify-between gap-3">
              <span className="flex items-center gap-1.5 text-muted">
                Кто видит <Info text="Список вариантов берётся из TikTok для этого аккаунта. Для неаудированного приложения работает только «Только я»." />
              </span>
              <select className={cn(inputBase, "py-1")} value={a.settings.privacy_level} onChange={(e) => set({ privacy_level: e.target.value as PrivacyLevel })}>
                {options.map((o) => (
                  <option key={o} value={o}>
                    {PRIVACY_LABEL[o] ?? o}
                  </option>
                ))}
              </select>
            </div>
            {(
              [
                ["disable_comment", "Запретить комментарии"],
                ["disable_duet", "Запретить дуэты"],
                ["disable_stitch", "Запретить сшивки"],
                ["is_aigc", "Пометка «создано ИИ»"],
              ] as const
            ).map(([k, label]) => (
              <div key={k} className="flex items-center justify-between">
                <span className="text-muted">{label}</span>
                <Toggle checked={a.settings[k]} onChange={(v) => set({ [k]: v })} label={label} />
              </div>
            ))}
          </>
        )}
      </div>

      <div className="flex items-center justify-between border-t border-line pt-3 text-xs text-muted">
        <span>Вход действует до {a.refresh_expires_at ? new Date(a.refresh_expires_at).toLocaleDateString("ru-RU") : "—"}</span>
        <div className="flex gap-1">
          <Button
            variant="ghost"
            loading={check.isPending}
            onClick={() =>
              check.mutate(a.id, {
                onSuccess: () => toast({ kind: "success", title: "Аккаунт в порядке" }),
                onError: (e) => toast({ kind: "error", title: "Проверка не прошла", text: errText(e) }),
              })
            }
            title="Проверить подключение"
          >
            <RefreshCw className="h-4 w-4" />
          </Button>
          {confirm ? (
            <Button variant="danger" loading={remove.isPending} onClick={() => remove.mutate(a.id)}>
              Отключить?
            </Button>
          ) : (
            <Button variant="ghost" onClick={() => setConfirm(true)} title="Отключить аккаунт">
              <Trash2 className="h-4 w-4" />
            </Button>
          )}
        </div>
      </div>
      <p className="text-xs text-muted">Добавлен {relativeTime(a.created_at)}</p>
    </Card>
  );
}

function SoonCard({ icon, title, text }: { icon: React.ReactNode; title: string; text: string }) {
  return (
    <Card className="flex items-center gap-3 opacity-70">
      <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-panel-2">{icon}</div>
      <div className="flex-1">
        <div className="font-semibold">{title}</div>
        <div className="text-sm text-muted">{text}</div>
      </div>
      <Badge>скоро</Badge>
    </Card>
  );
}

export function AccountsPage() {
  const { data, isLoading, error } = useAccounts();
  const tiktok = (data ?? []).filter((a) => a.platform === "tiktok");
  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div>
        <h1 className="text-2xl font-semibold">Аккаунты</h1>
        <p className="text-muted">Куда Clip Farm публикует ролики. Токены хранятся в Диспетчере учётных данных Windows.</p>
      </div>
      <ErrorBox error={error} />
      {isLoading ? <Spinner /> : <TikTokSetup hasAccounts={tiktok.length > 0} />}
      {tiktok.length > 0 && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {tiktok.map((a) => (
            <AccountCard key={a.id} a={a} />
          ))}
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <SoonCard icon={<Youtube className="h-6 w-6 text-red-500" />} title="YouTube Shorts" text="YouTube Data API v3, вход через Google" />
        <SoonCard icon={<Instagram className="h-6 w-6 text-pink-400" />} title="Instagram Reels" text="Graph API, нужен бизнес-аккаунт" />
      </div>
    </div>
  );
}
