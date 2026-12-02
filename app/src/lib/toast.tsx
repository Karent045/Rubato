import { notifyNative } from "../components/SystemBridge";
import { AlertTriangle, CheckCircle2, Info, X } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "../components/ui";
import { api } from "./api";

type Kind = "success" | "error" | "info";
interface Toast {
  id: number;
  kind: Kind;
  title: string;
  text?: string;
  action?: { label: string; onClick: () => void };
}

type Push = (t: Omit<Toast, "id">) => void;
const Ctx = createContext<Push>(() => {});
export const useToast = () => useContext(Ctx);

const ICON: Record<Kind, ReactNode> = {
  success: <CheckCircle2 className="h-5 w-5 text-emerald-400" />,
  error: <AlertTriangle className="h-5 w-5 text-red-400" />,
  info: <Info className="h-5 w-5 text-sky-400" />,
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const seq = useRef(0);
  const close = useCallback((id: number) => setItems((xs) => xs.filter((x) => x.id !== id)), []);
  const push = useCallback<Push>(
    (t) => {
      const id = ++seq.current;
      setItems((xs) => [...xs.slice(-4), { ...t, id }]);
      setTimeout(() => close(id), t.kind === "error" ? 9000 : 5000);
    },
    [close],
  );
  return (
    <Ctx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed bottom-24 right-4 z-50 flex w-96 flex-col gap-2">
        {items.map((t) => (
          <div
            key={t.id}
            className={cn(
              "pointer-events-auto flex gap-3 rounded-2xl border bg-panel-2/95 p-4 shadow-2xl backdrop-blur",
              "animate-[toast-in_.2s_ease-out]",
              t.kind === "error" ? "border-red-500/30" : t.kind === "success" ? "border-emerald-500/30" : "border-line",
            )}
          >
            {ICON[t.kind]}
            <div className="min-w-0 flex-1">
              <div className="font-medium">{t.title}</div>
              {t.text && <div className="mt-0.5 break-words text-sm text-muted">{t.text}</div>}
              {t.action && (
                <button className="mt-2 text-sm font-medium text-accent-2 hover:underline" onClick={t.action.onClick}>
                  {t.action.label}
                </button>
              )}
            </div>
            <button onClick={() => close(t.id)} className="self-start text-muted hover:text-white" aria-label="Закрыть">
              <X className="h-4 w-4" />
            </button>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

const EVENT_KIND: Record<string, Kind> = {
  publish_ok: "success",
  publish_failed: "error",
  account_expired: "error",
  account_connected: "success",
  stream_live: "info",
  moments_found: "success",
  render_done: "success",
  render_failed: "error",
  music_connected: "success",
  marker: "info",
  disk_low: "error",
  telegram_linked: "success",
};
const EVENT_TITLE: Record<string, string> = {
  publish_ok: "Ролик опубликован",
  publish_failed: "Ошибка публикации",
  account_expired: "Нужен повторный вход",
  account_connected: "Аккаунт подключён",
  stream_live: "🔴 Стрим начался",
  moments_found: "Найдены новые моменты",
  render_done: "Ролик смонтирован",
  render_failed: "Ошибка монтажа",
  music_connected: "Rubato подключён",
  marker: "📍 Клип сейчас!",
  disk_low: "Мало места на диске",
  telegram_linked: "Telegram привязан",
};

/** Опрашивает события бэкенда и показывает их тостами. */
export function EventsWatcher() {
  const push = useToast();
  const cursor = useRef(0);
  useEffect(() => {
    let stop = false;
    const tick = async () => {
      try {
        const evs = await api.events(cursor.current);
        for (const e of evs) {
          cursor.current = Math.max(cursor.current, e.id);
          if (e.event && e.event !== "cursor") {
            push({ kind: EVENT_KIND[e.event] ?? "info", title: EVENT_TITLE[e.event] ?? "Событие", text: e.message });
            notifyNative(EVENT_TITLE[e.event] ?? "Clip Farm", e.message, true);
          }
        }
      } catch {
        /* бэкенд временно недоступен */
      }
      if (!stop) setTimeout(tick, 3000);
    };
    tick();
    return () => {
      stop = true;
    };
  }, [push]);
  return null;
}

export function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
