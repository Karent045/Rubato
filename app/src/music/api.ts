import { useQuery } from "@tanstack/react-query";
import { ApiError, absUrl, request } from "../lib/api";
import type { MusicStatus } from "./types";

type Listener = () => void;
const authListeners = new Set<Listener>();
/** Срабатывает, когда Rubato отвечает «вход истёк». */
export const onRubatoAuthError = (f: Listener) => {
  authListeners.add(f);
  return () => void authListeners.delete(f);
};

/** Ссылки на медиа приходят из бэкенда как /api/music/media?u=… — делаем их абсолютными с токеном Clip Farm. */
function absolutize<T>(v: T): T {
  if (typeof v === "string") return (v.startsWith("/api/music/media?") ? absUrl(v) : v) as T;
  if (Array.isArray(v)) return v.map(absolutize) as T;
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[k] = absolutize(x);
    return out as T;
  }
  return v;
}

/** Запрос к API Rubato через прокси Clip Farm. path — как в Rubato, например `/api/library?sort=recent`. */
export async function rb<T = unknown>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const p = path.replace(/^\/api\//, "");
  try {
    const data = await request<T>(`/api/music/api/${p}`, {
      method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    return absolutize(data);
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) authListeners.forEach((f) => f());
    throw e;
  }
}

export const music = {
  status: async () => absolutize(await request<MusicStatus>("/api/music/status")),
  login: () => request<{ code: string; check: string; bot_url: string; expires_in: number }>("/api/music/login", { method: "POST" }),
  poll: (code: string) => request<{ status: "pending" | "done" }>(`/api/music/login/${code}`),
  logout: () => request<void>("/api/music/logout", { method: "POST" }),
};

export const useMusicStatus = () => useQuery({ queryKey: ["music", "status"], queryFn: music.status, staleTime: 60_000 });

/** react-query поверх rb(); ключ = путь. */
export function useRb<T>(path: string | null, refetchMs?: number) {
  return useQuery({
    queryKey: ["rb", path],
    queryFn: () => rb<T>(path!),
    enabled: !!path,
    refetchInterval: refetchMs,
    staleTime: 30_000,
    retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2,
  });
}
