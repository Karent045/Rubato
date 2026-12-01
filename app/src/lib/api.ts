import type {
  Account,
  AppSettings,
  AppSettingsOut,
  Clip,
  Dashboard,
  FarmStats,
  Marker,
  TelegramStatus,
  LogEntry,
  PlatformSetup,
  PublishRequest,
  QueueItem,
  TikTokSettings,
  SecretsStatus,
  Streamer,
  StreamerCreate,
  StreamerOverview,
  StreamerUpdate,
  SystemStats,
} from "./types";

interface BackendInfo {
  url: string;
  token: string | null;
  /** Код выхода, если процесс бэкенда уже завершился. */
  exited: number | null;
}

let backend: BackendInfo | null = null;

export const isTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export async function resolveBackend(): Promise<BackendInfo> {
  if (isTauri()) {
    const { invoke } = await import("@tauri-apps/api/core");
    backend = await invoke<BackendInfo>("backend_info");
  } else {
    // Браузер: собранный интерфейс отдаёт сам сервер Clip Farm (тот же адрес),
    // в режиме разработки — бэкенд, запущенный вручную на 8765.
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(TOKEN_KEY);
    } catch {
      /* приватный режим */
    }
    backend = {
      url: import.meta.env.VITE_BACKEND_URL ?? (import.meta.env.PROD ? window.location.origin : "http://127.0.0.1:8765"),
      token: import.meta.env.VITE_BACKEND_TOKEN ?? saved,
      exited: null,
    };
  }
  return backend;
}

const TOKEN_KEY = "clipfarm.token";

/** Серверный режим: вход по паролю. Возвращает true, если пароль не нужен или вход выполнен. */
export async function webAuthStatus(): Promise<{ password: boolean; server: boolean }> {
  if (!backend) await resolveBackend();
  const r = await fetch(`${backend!.url}/api/auth/status`);
  if (!r.ok) throw new ApiError(r.status, "Сервер недоступен");
  return r.json();
}

export async function webLogin(password: string): Promise<void> {
  if (!backend) await resolveBackend();
  const r = await fetch(`${backend!.url}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password }),
  });
  if (!r.ok) throw new ApiError(r.status, r.status === 401 ? "Неверный пароль" : `Ошибка ${r.status}`);
  const { token } = await r.json();
  backend!.token = token;
  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch {
    /* */
  }
}

export function webLogout(): void {
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* */
  }
  window.location.reload();
}

/** Открыть ссылку во внешнем браузере (в Tauri обычный <a target=_blank> не работает). */
export async function openExternal(url: string): Promise<void> {
  if (isTauri()) {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url);
  } else {
    window.open(url, "_blank", "noopener");
  }
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

/** Абсолютный URL ресурса бэкенда, путь уже может содержать query (?u=…). */
export function absUrl(pathWithQuery: string): string {
  if (!backend) return pathWithQuery;
  const sep = pathWithQuery.includes("?") ? "&" : "?";
  return `${backend.url}${pathWithQuery}${backend.token ? `${sep}token=${encodeURIComponent(backend.token)}` : ""}`;
}

function formatDetail(detail: unknown): string {
  if (typeof detail === "string") return detail;
  if (detail && typeof detail === "object" && "message" in detail) return String((detail as { message: unknown }).message);
  if (Array.isArray(detail)) {
    return detail
      .map((d: { loc?: unknown[]; msg?: string }) => {
        const field = d.loc?.filter((x) => x !== "body").join(".");
        return field ? `${field}: ${d.msg}` : d.msg;
      })
      .join("; ");
  }
  return JSON.stringify(detail);
}

/** URL медиафайла бэкенда для <video>/<img> (токен передаётся в query, заголовок тут не задать). */
export function mediaUrl(path: string, version?: string | number): string {
  if (!backend) return "";
  const q = new URLSearchParams();
  if (backend.token) q.set("token", backend.token);
  if (version !== undefined) q.set("v", String(version));
  return `${backend.url}${path}?${q}`;
}

export async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!backend) await resolveBackend();
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type"))
    headers.set("Content-Type", "application/json");
  if (backend!.token) headers.set("X-ClipFarm-Token", backend!.token);

  let res: Response;
  try {
    res = await fetch(`${backend!.url}${path}`, { ...init, headers });
  } catch {
    throw new ApiError(0, "Бэкенд недоступен");
  }
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    let code: string | undefined;
    try {
      const body = await res.json();
      if (body?.detail) msg = formatDetail(body.detail);
      if (body?.detail && typeof body.detail === "object" && "code" in body.detail) code = String(body.detail.code);
    } catch {
      /* тело не JSON */
    }
    throw new ApiError(res.status, msg, code);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/** POST/GET, возвращающий картинку (предпросмотр) вместе с заголовками ответа. */
export async function requestBlob(path: string, init: RequestInit = {}): Promise<{ blob: Blob; headers: Headers }> {
  if (!backend) await resolveBackend();
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData)) headers.set("Content-Type", "application/json");
  if (backend!.token) headers.set("X-ClipFarm-Token", backend!.token);
  const res = await fetch(`${backend!.url}${path}`, { ...init, headers });
  if (!res.ok) {
    let msg = `${res.status}`;
    try {
      const b = await res.json();
      if (b?.detail) msg = formatDetail(b.detail);
    } catch {
      /* */
    }
    throw new ApiError(res.status, msg);
  }
  return { blob: await res.blob(), headers: res.headers };
}

const json = (body: unknown) => JSON.stringify(body);

export const api = {
  health: () => request<{ status: string; version: string }>("/api/health"),

  overview: () => request<StreamerOverview[]>("/api/overview"),
  streamer: (id: number) => request<StreamerOverview>(`/api/streamers/${id}`),
  createStreamer: (data: StreamerCreate) =>
    request<Streamer>("/api/streamers", { method: "POST", body: json(data) }),
  updateStreamer: (id: number, data: StreamerUpdate) =>
    request<Streamer>(`/api/streamers/${id}`, { method: "PATCH", body: json(data) }),
  deleteStreamer: (id: number) => request<void>(`/api/streamers/${id}`, { method: "DELETE" }),
  clips: (id: number) => request<Clip[]>(`/api/streamers/${id}/clips`),
  importClip: (streamerId: number, file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    return request<Clip>(`/api/streamers/${streamerId}/clips/import`, { method: "POST", body: fd });
  },
  updateClip: (id: number, data: Partial<Pick<Clip, "title" | "description" | "hashtags">>) =>
    request<Clip>(`/api/clips/${id}`, { method: "PATCH", body: json(data) }),
  deleteClip: (id: number) => request<void>(`/api/clips/${id}`, { method: "DELETE" }),
  publishClip: (id: number, data: PublishRequest) =>
    request<Clip>(`/api/clips/${id}/publish`, { method: "POST", body: json(data) }),
  unscheduleClip: (id: number) => request<Clip>(`/api/clips/${id}/unschedule`, { method: "POST" }),
  setStreamerAccounts: (id: number, account_ids: number[]) =>
    request<Streamer>(`/api/streamers/${id}/accounts`, { method: "PUT", body: json({ account_ids }) }),

  publications: (view: "queue" | "history" | "failed", streamer_id?: number) =>
    request<QueueItem[]>(`/api/publications?view=${view}${streamer_id ? `&streamer_id=${streamer_id}` : ""}`),
  cancelPublication: (id: number) => request<void>(`/api/publications/${id}/cancel`, { method: "POST" }),
  retryPublication: (id: number) => request<void>(`/api/publications/${id}/retry`, { method: "POST" }),
  dashboard: () => request<Dashboard>("/api/dashboard"),
  stats: (days = 14) => request<FarmStats>(`/api/stats?days=${days}`),
  addMarker: (sid: number, note = "") =>
    request<Marker>(`/api/streamers/${sid}/markers`, { method: "POST", body: JSON.stringify({ note }) }),
  markers: (sid?: number) => request<Marker[]>(`/api/markers${sid ? `?streamer_id=${sid}` : ""}`),
  completeTikTok: (url: string) =>
    request<unknown>("/api/accounts/tiktok/complete", { method: "POST", body: JSON.stringify({ url }) }),
  purgeRecordings: (all = false) =>
    request<{ deleted: number; freed_gb: number }>(`/api/recordings/purge${all ? "?all=true" : ""}`, { method: "POST" }),
  telegram: () => request<TelegramStatus>("/api/telegram"),
  telegramLink: () => request<{ bot: string; code: string; url: string }>("/api/telegram/link", { method: "POST" }),
  telegramTest: () => request<void>("/api/telegram/test", { method: "POST" }),
  telegramUnlink: () => request<void>("/api/telegram/unlink", { method: "POST" }),
  events: (after_id: number) => request<LogEntry[]>(`/api/events?after_id=${after_id}`),

  accounts: () => request<Account[]>("/api/accounts"),
  tiktokSetup: () => request<PlatformSetup>("/api/platforms/tiktok"),
  connectTikTok: () =>
    request<{ flow_id: string; auth_url: string; redirect_uri: string }>("/api/accounts/tiktok/connect", { method: "POST" }),
  oauthFlow: (id: string) =>
    request<{ status: "pending" | "done" | "error"; account_id: number | null; error: string | null }>(`/api/oauth/flows/${id}`),
  updateAccount: (id: number, settings: Partial<TikTokSettings>) =>
    request<Account>(`/api/accounts/${id}`, { method: "PATCH", body: json({ settings }) }),
  checkAccount: (id: number) => request<Account>(`/api/accounts/${id}/check`, { method: "POST" }),
  deleteAccount: (id: number) => request<void>(`/api/accounts/${id}`, { method: "DELETE" }),

  settings: () => request<AppSettingsOut>("/api/settings"),
  saveSettings: (data: AppSettings) => request<AppSettingsOut>("/api/settings", { method: "PUT", body: json(data) }),
  secrets: () => request<SecretsStatus>("/api/secrets"),
  setSecret: (name: string, value: string) =>
    request<void>(`/api/secrets/${name}`, { method: "PUT", body: json({ value }) }),
  deleteSecret: (name: string) => request<void>(`/api/secrets/${name}`, { method: "DELETE" }),

  logs: (params: { streamer_id?: number; min_level?: string; limit?: number } = {}) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined) q.set(k, String(v));
    return request<LogEntry[]>(`/api/logs?${q}`);
  },

  system: () => request<SystemStats>("/api/system"),
  killProcess: (pid: number) => request<void>(`/api/system/processes/${pid}/kill`, { method: "POST" }),
};
