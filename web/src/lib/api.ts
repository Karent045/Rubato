'use client';
import { useCallback, useEffect, useRef, useState } from 'react';

let token: string | null = null;
export function setToken(t: string | null) {
  token = t;
  try { t ? localStorage.setItem('rb_token', t) : localStorage.removeItem('rb_token'); } catch { /* storage may be unavailable */ }
}
export function loadToken() { try { token = localStorage.getItem('rb_token'); } catch { token = null; } return token; }
export const getToken = () => token;

export class ApiError extends Error { constructor(public status: number, message: string, public code?: string) { super(message); } }
type Listener = (e: ApiError) => void;
const authListeners = new Set<Listener>();
export const onAuthError = (f: Listener) => { authListeners.add(f); return () => authListeners.delete(f); };
const subListeners = new Set<Listener>();
/** Fired when the server says the channel subscription is required. */
export const onSubscribeRequired = (f: Listener) => { subListeners.add(f); return () => subListeners.delete(f); };

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; form?: FormData; signal?: AbortSignal; admin?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  const t = opts.admin ? sessionStorage.getItem('rb_admin') : token;
  if (t) headers.authorization = `Bearer ${t}`;
  let body: BodyInit | undefined;
  if (opts.form) body = opts.form;
  else if (opts.body !== undefined) { headers['content-type'] = 'application/json'; body = JSON.stringify(opts.body); }
  let res: Response;
  try {
    res = await fetch(path, { method: opts.method ?? (body ? 'POST' : 'GET'), headers, body, signal: opts.signal });
  } catch (e: any) {
    if (e?.name === 'AbortError') throw e;
    throw new ApiError(0, 'Нет соединения с сервером. Проверьте интернет.');
  }
  const ct = res.headers.get('content-type') ?? '';
  const data = ct.includes('json') ? await res.json().catch(() => null) : null;
  if (!res.ok) {
    const err = new ApiError(res.status, data?.message ?? `Ошибка ${res.status}`, data?.error);
    if (res.status === 401 && !opts.admin) authListeners.forEach((f) => f(err));
    if (res.status === 403 && data?.error === 'subscribe_required') subListeners.forEach((f) => f(err));
    throw err;
  }
  return data as T;
}

/** Upload with progress (fetch has no upload progress). */
export function uploadWithProgress<T = any>(path: string, form: FormData, onProgress: (p: number) => void): { promise: Promise<T>; abort: () => void } {
  const xhr = new XMLHttpRequest();
  const promise = new Promise<T>((resolve, reject) => {
    xhr.open('POST', path);
    if (token) xhr.setRequestHeader('authorization', `Bearer ${token}`);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      let data: any = null; try { data = JSON.parse(xhr.responseText); } catch { /* */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data);
      else reject(new ApiError(xhr.status, data?.message ?? (xhr.status === 413 ? 'Файл слишком большой' : `Ошибка ${xhr.status}`)));
    };
    xhr.onerror = () => reject(new ApiError(0, 'Сеть недоступна — загрузка прервана'));
    xhr.onabort = () => reject(new ApiError(0, 'Загрузка отменена'));
    xhr.send(form);
  });
  return { promise, abort: () => xhr.abort() };
}

// ---- tiny SWR-style cache ----
const cache = new Map<string, { data: any; at: number }>();
const subs = new Map<string, Set<() => void>>();
export function mutate(key: string | ((k: string) => boolean), data?: any) {
  const keys = typeof key === 'string' ? [key] : [...cache.keys(), ...subs.keys()].filter(key);
  for (const k of new Set(keys)) {
    if (data !== undefined) cache.set(k, { data, at: Date.now() }); else cache.delete(k);
    subs.get(k)?.forEach((f) => f());
  }
}
export const invalidate = (prefix: string) => mutate((k) => k.startsWith(prefix));

/** Warm the cache for a page about to open (the flying cover needs the header rendered right away). */
const warming = new Set<string>();
export function prefetchApi(path: string) {
  if (cache.has(path) || warming.has(path)) return;
  warming.add(path);
  api(path).then((d) => { if (!cache.has(path)) mutate(path, d); }).catch(() => {}).finally(() => warming.delete(path));
}
/** Detail route → the API call its page makes first. */
export function apiForRoute(pathname: string): string | null {
  const m = pathname.match(/^\/(mood|playlist|track|artist)\/([^/]+)$/);
  if (!m) return null;
  return `/api/${({ mood: 'moods', playlist: 'playlists', track: 'tracks', artist: 'artists' } as const)[m[1] as 'mood']}/${m[2]}`;
}

export function useApi<T = any>(path: string | null, opts: { refreshMs?: number } = {}) {
  const [, force] = useState(0);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(false);
  const inflight = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    if (!path) return;
    inflight.current?.abort();
    const ac = new AbortController(); inflight.current = ac;
    setLoading(true);
    try {
      const d = await api<T>(path, { signal: ac.signal });
      cache.set(path, { data: d, at: Date.now() }); setError(null); force((x) => x + 1);
    } catch (e: any) { if (e?.name !== 'AbortError') setError(e); }
    finally { if (inflight.current === ac) setLoading(false); }
  }, [path]);
  useEffect(() => {
    if (!path) return;
    const f = () => { if (!cache.has(path)) load(); else force((x) => x + 1); };
    if (!subs.has(path)) subs.set(path, new Set());
    subs.get(path)!.add(f);
    load();
    const t = opts.refreshMs ? setInterval(load, opts.refreshMs) : null;
    return () => { subs.get(path)?.delete(f); inflight.current?.abort(); if (t) clearInterval(t); };
  }, [path, load, opts.refreshMs]);
  const data = path ? (cache.get(path)?.data as T | undefined) : undefined;
  return { data, error, loading: loading && !data, reload: load, set: (d: T) => path && mutate(path, d) };
}
