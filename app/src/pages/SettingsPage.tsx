import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, KeyRound, Trash2 } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { DiskUsage } from "../components/DiskUsage";
import { TelegramPanel } from "../components/TelegramPanel";
import { Button, Card, ErrorBox, Field, Info, Spinner, Toggle, inputCls } from "../components/ui";
import { useSaveSettings, useSecretMutations, useSecrets, useSettings } from "../lib/hooks";
import type { AppSettings, AppSettingsOut } from "../lib/types";
import { api } from "../lib/api";
import { errText, useToast } from "../lib/toast";

const SECRET_HINTS: Record<string, string> = {
  twitch_client_id: "Создайте приложение на dev.twitch.tv/console → Applications. Нужен для отслеживания онлайна и Get Clips API.",
  twitch_client_secret: "Секрет того же приложения Twitch. Хранится в Диспетчере учётных данных Windows, не в файлах.",
  llm_api_key: "Ключ API выбранного LLM-провайдера. Используется для поиска моментов и генерации заголовков.",
  telegram_bot_token: "Токен бота от @BotFather. Хранится в защищённом хранилище, в интерфейс не возвращается.",
  groq_api_key: "Бесплатный ключ: console.groq.com → API Keys → Create API Key. Нужен для субтитров Whisper Large v3 в облаке.",
  tiktok_client_key: "Client key приложения на developers.tiktok.com → Manage apps → ваше приложение → Credentials.",
  tiktok_client_secret: "Client secret того же приложения. Хранится в Диспетчере учётных данных Windows.",
};

export function SecretRow({ name, label, isSet }: { name: string; label: string; isSet: boolean }) {
  const [value, setValue] = useState("");
  const { set, remove } = useSecretMutations();
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-1.5 text-sm text-slate-300">
        {label}
        <Info text={SECRET_HINTS[name] ?? ""} />
        {isSet && (
          <span className="ml-auto flex items-center gap-1 text-xs text-emerald-400">
            <CheckCircle2 className="h-3.5 w-3.5" /> сохранён
          </span>
        )}
      </div>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          set.mutate({ name, value }, { onSuccess: () => setValue("") });
        }}
      >
        <input
          type="password"
          autoComplete="off"
          className={inputCls}
          placeholder={isSet ? "•••••••• (введите, чтобы заменить)" : "не задан"}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <Button type="submit" variant="primary" disabled={!value.trim()} loading={set.isPending}>
          <KeyRound className="h-4 w-4" />
          Сохранить
        </Button>
        {isSet && (
          <Button type="button" variant="ghost" onClick={() => remove.mutate(name)} loading={remove.isPending} title="Удалить">
            <Trash2 className="h-4 w-4" />
          </Button>
        )}
      </form>
      <ErrorBox error={set.error ?? remove.error} />
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <h2 className="mb-4 text-lg font-semibold">{title}</h2>
      <div className="space-y-4">{children}</div>
    </Card>
  );
}

function ToggleRow({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center justify-between">
      <span className="flex items-center gap-1.5 text-sm text-slate-300">
        {label} <Info text={hint} />
      </span>
      <Toggle checked={checked} onChange={onChange} label={label} />
    </div>
  );
}

function SettingsForm({ initial }: { initial: AppSettingsOut }) {
  const [f, setF] = useState<AppSettings>(initial);
  useEffect(() => setF(initial), [initial]);
  const save = useSaveSettings();
  const secrets = useSecrets();
  const set = <K extends keyof AppSettings>(k: K, v: AppSettings[K]) => setF((p) => ({ ...p, [k]: v }));
  const dirty = JSON.stringify(f) !== JSON.stringify(Object.fromEntries(Object.keys(f).map((k) => [k, initial[k as keyof AppSettings]])));
  const secret = (name: string) =>
    secrets.data ? <SecretRow key={name} name={name} label={secrets.data.labels[name]} isSet={secrets.data.secrets[name]} /> : null;

  return (
    <div className="mx-auto max-w-3xl space-y-4 pb-24">
      <h1 className="text-2xl font-semibold">Настройки</h1>

      <Section title="Twitch">
        {secret("twitch_client_id")}
        {secret("twitch_client_secret")}
      </Section>

      <Section title="LLM (заголовки и описания)">
        <Field label="Провайдер" hint="OpenAI, Anthropic или любой OpenAI-совместимый сервер (например, локальный).">
          <select className={inputCls} value={f.llm_provider} onChange={(e) => set("llm_provider", e.target.value as AppSettings["llm_provider"])}>
            <option value="openai">OpenAI</option>
            <option value="anthropic">Anthropic</option>
            <option value="openai_compatible">OpenAI-совместимый</option>
          </select>
        </Field>
        <Field label="Модель" hint="Идентификатор модели у провайдера. Лучше брать быструю и недорогую — запросов будет много.">
          <input className={inputCls} value={f.llm_model} onChange={(e) => set("llm_model", e.target.value)} placeholder="например, имя модели из документации провайдера" />
        </Field>
        {f.llm_provider === "openai_compatible" && (
          <Field label="Base URL" hint="Адрес OpenAI-совместимого API, например http://localhost:11434/v1">
            <input className={inputCls} value={f.llm_base_url ?? ""} onChange={(e) => set("llm_base_url", e.target.value || null)} />
          </Field>
        )}
        {secret("llm_api_key")}
      </Section>

      <Section title="Распознавание речи и субтитры">
        <Field label="Когда делать субтитры" hint="«По кнопке» — только в роликах, где нажали «Применить субтитры» (в галерее или в Telegram). «Во всех» — в каждом ролике.">
          <select className={inputCls} value={f.subtitles_mode} onChange={(e) => set("subtitles_mode", e.target.value as AppSettings["subtitles_mode"])}>
            <option value="manual">По кнопке «Применить субтитры»</option>
            <option value="auto">Во всех роликах</option>
          </select>
        </Field>
        <Field label="Чем распознавать" hint="«Облако» — Whisper Large v3 (самая точная) через Groq, сервер не нагружается. «На этом компьютере» — faster-whisper, нужна видеокарта или сильный процессор.">
          <select className={inputCls} value={f.stt_engine} onChange={(e) => set("stt_engine", e.target.value as AppSettings["stt_engine"])}>
            <option value="auto">Авто: облако, если есть ключ</option>
            <option value="cloud">Облако (Groq)</option>
            <option value="local">На этом компьютере</option>
          </select>
        </Field>
        {f.stt_engine !== "local" && (
          <>
            <Field label="Облачная модель" hint="Large v3 — максимальная точность. Turbo — быстрее, точность чуть ниже.">
              <select className={inputCls} value={f.stt_cloud_model} onChange={(e) => set("stt_cloud_model", e.target.value as AppSettings["stt_cloud_model"])}>
                <option value="whisper-large-v3">Whisper Large v3 (лучшая)</option>
                <option value="whisper-large-v3-turbo">Whisper Large v3 Turbo</option>
              </select>
            </Field>
            {secret("groq_api_key")}
            <ToggleRow
              label="Искать моменты по речи"
              hint="Вся запись расшифровывается (Whisper Turbo), смех и бурные реакции в речи поднимают оценку, а ИИ читает текст и выбирает смешные моменты — даже если чат молчит. Бесплатный лимит Groq ≈ 8 часов звука в сутки."
              checked={f.speech_scan}
              onChange={(v) => set("speech_scan", v)}
            />
            <ToggleRow
              label="Заголовки слышат стримера"
              hint="Речь каждого нового ролика распознаётся в облаке, и ИИ пишет заголовок по тому, что реально сказано. Субтитры от этого не включаются, но потом применяются мгновенно."
              checked={f.titles_use_speech}
              onChange={(v) => set("titles_use_speech", v)}
            />
          </>
        )}
        {f.stt_engine !== "cloud" && (
          <div className="grid grid-cols-2 gap-4">
            <Field label="Модель Whisper (локально)" hint="Больше — точнее, но медленнее. На GPU разумно medium/large-v3, на CPU — small.">
              <select className={inputCls} value={f.whisper_model} onChange={(e) => set("whisper_model", e.target.value as AppSettings["whisper_model"])}>
                {["tiny", "base", "small", "medium", "large-v3"].map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </Field>
            <Field label="Устройство" hint="«Авто» — GPU (CUDA), если доступен, иначе CPU.">
              <select className={inputCls} value={f.whisper_device} onChange={(e) => set("whisper_device", e.target.value as AppSettings["whisper_device"])}>
                <option value="auto">Авто</option>
                <option value="cuda">GPU (CUDA)</option>
                <option value="cpu">CPU</option>
              </select>
            </Field>
          </div>
        )}
      </Section>

      <Section title="Публикация">
        <p className="text-sm text-muted">Аккаунты TikTok, YouTube и Instagram подключаются в разделе «Аккаунты» (иконка пользователя в верхней панели).</p>
      </Section>

      <Section title="Папки и диск">
        <DiskUsage />
        <Field label="Папка записей" hint={`Пусто — по умолчанию: ${initial.effective_recordings_dir}`}>
          <input className={inputCls} value={f.recordings_dir ?? ""} onChange={(e) => set("recordings_dir", e.target.value || null)} placeholder={initial.effective_recordings_dir} />
        </Field>
        <Field label="Папка роликов" hint={`Пусто — по умолчанию: ${initial.effective_clips_dir}`}>
          <input className={inputCls} value={f.clips_dir ?? ""} onChange={(e) => set("clips_dir", e.target.value || null)} placeholder={initial.effective_clips_dir} />
        </Field>
        <Field label="Лимит диска, ГБ" hint="При превышении самые старые обработанные записи удаляются автоматически.">
          <input type="number" min={5} className={inputCls} value={f.disk_limit_gb} onChange={(e) => set("disk_limit_gb", Number(e.target.value))} />
        </Field>
        <Field
          label="Качество записи"
          hint="720p занимает примерно вдвое меньше места и вдвое легче для сервера. Для вертикальных роликов разницы почти не видно. «Авто» — 720p на слабом сервере (меньше 1.5 CPU), иначе лучшее."
        >
          <select className={inputCls} value={f.record_quality} onChange={(e) => set("record_quality", e.target.value as AppSettings["record_quality"])}>
            <option value="auto">Авто</option>
            <option value="best">Лучшее (1080p60)</option>
            <option value="1080p">1080p</option>
            <option value="720p">720p — экономно</option>
            <option value="480p">480p — минимум места</option>
          </select>
        </Field>
        <Field
          label="Записи после нарезки"
          hint="Ролики, их исходники и субтитры остаются всегда. Запись нужна только для ручной нарезки на Таймлайне и повторного анализа."
        >
          <select className={inputCls} value={f.recordings_keep_h} onChange={(e) => set("recordings_keep_h", Number(e.target.value))}>
            <option value={0}>Хранить (удаляются только при нехватке места)</option>
            <option value={1}>Удалять через 1 час — оставлять только ролики</option>
            <option value={6}>Удалять через 6 часов</option>
            <option value={24}>Удалять через сутки</option>
            <option value={72}>Удалять через 3 дня</option>
          </select>
        </Field>
        <PurgeButton />
        <p className="text-xs text-muted">Данные приложения: {initial.data_dir}</p>
      </Section>

      <Section title="Система">
        <ToggleRow label="Автозапуск с Windows" hint="Запускать Clip Farm при входе в Windows — сразу в трей, запись начнётся сама." checked={f.autostart} onChange={(v) => set("autostart", v)} />
        <ToggleRow label="Сворачивать в трей" hint="Крестик прячет окно в трей: запись, монтаж и публикация продолжаются. Выход — правой кнопкой по значку в трее." checked={f.minimize_to_tray} onChange={(v) => set("minimize_to_tray", v)} />
      </Section>

      <Section title="Музыка (Rubato)">
        <Field label="Адрес сервера Rubato" hint="Сервер вашей музыкальной платформы Rubato. После смены адреса войдите заново во вкладке «Музыка».">
          <input className={inputCls} value={f.rubato_url} onChange={(e) => set("rubato_url", e.target.value.trim())} placeholder="https://…" />
        </Field>
      </Section>

      <Section title="Telegram-бот: ферма в кармане">
        <TelegramPanel />
        {secret("telegram_bot_token")}
      </Section>

      <div className="fixed bottom-0 left-0 right-0 border-t border-line bg-panel/95 px-6 py-3 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center justify-end gap-3">
          <div className="flex-1">
            <ErrorBox error={save.error} />
          </div>
          {save.isSuccess && !dirty && <span className="text-sm text-emerald-400">Сохранено</span>}
          <Button variant="ghost" disabled={!dirty} onClick={() => setF(initial)}>
            Сбросить
          </Button>
          <Button variant="primary" disabled={!dirty} loading={save.isPending} onClick={() => save.mutate(f)}>
            Сохранить
          </Button>
        </div>
      </div>
    </div>
  );
}

export function SettingsPage() {
  const { data, error, isLoading } = useSettings();
  if (isLoading) return <Spinner className="mx-auto mt-20 h-8 w-8" />;
  if (error || !data) return <ErrorBox error={error} />;
  return <SettingsForm initial={data} />;
}

function PurgeButton() {
  const push = useToast();
  const qc = useQueryClient();
  const [ask, setAsk] = useState<null | "cut" | "all">(null);
  const [busy, setBusy] = useState(false);
  const run = async (all: boolean) => {
    setBusy(true);
    try {
      const r = await api.purgeRecordings(all);
      push({ kind: "success", title: `Удалено записей: ${r.deleted}`, text: `Освобождено ${r.freed_gb} ГБ. Ролики на месте.` });
      qc.invalidateQueries({ queryKey: ["disk"] });
    } catch (e) {
      push({ kind: "error", title: "Не получилось", text: errText(e) });
    } finally {
      setBusy(false);
      setAsk(null);
    }
  };
  if (ask) {
    return (
      <div className="space-y-3 rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-sm">
        <div className="font-semibold text-red-200">
          {ask === "all" ? "Удалить ВСЕ записи прямо сейчас?" : "Удалить все уже нарезанные записи?"}
        </div>
        <div className="text-slate-300">
          {ask === "all"
            ? "Удалятся все записи, кроме той, что пишется прямо сейчас. Из ещё не нарезанных кусков роликов уже не будет. Готовые ролики останутся."
            : "Готовые ролики останутся. Вырезать что-то вручную на Таймлайне из этих стримов будет нельзя."}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="danger" loading={busy} onClick={() => run(ask === "all")}>
            <Trash2 className="h-4 w-4" /> Да, удалить
          </Button>
          <Button variant="ghost" onClick={() => setAsk(null)}>
            Отмена
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2 sm:flex-row">
      <Button variant="ghost" onClick={() => setAsk("cut")}>
        <Trash2 className="h-4 w-4" /> Удалить нарезанные записи
      </Button>
      <Button variant="danger" onClick={() => setAsk("all")}>
        <Trash2 className="h-4 w-4" /> Удалить все записи сейчас
      </Button>
    </div>
  );
}
