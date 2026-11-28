'use client';
/**
 * Controls the official SoundCloud embedded player through its Widget API
 * (https://developers.soundcloud.com/docs/api/html5-widget). One persistent iframe for the whole app,
 * so playback continues across pages. SoundCloud streams the audio; we only drive play/pause/seek/volume.
 */
import { create } from 'zustand';

type Widget = {
  bind: (ev: string, cb: (e?: any) => void) => void; unbind: (ev: string) => void;
  play: () => void; pause: () => void; seekTo: (ms: number) => void; setVolume: (v: number) => void;
  getDuration: (cb: (ms: number) => void) => void; getPosition: (cb: (ms: number) => void) => void;
  load: (url: string, opts: Record<string, unknown>) => void;
};
declare global { interface Window { SC?: { Widget: ((el: HTMLIFrameElement) => Widget) & { Events: Record<string, string> } } } }

export interface ScHostState { active: boolean; ready: boolean; playing: boolean; needsTap: boolean; trackUrl: string | null }
export const useScHost = create<ScHostState>(() => ({ active: false, ready: false, playing: false, needsTap: false, trackUrl: null }));

export interface ScCallbacks { onPlay: () => void; onPause: () => void; onFinish: () => void; onProgress: (ms: number) => void; onDuration: (ms: number) => void; onError: (msg: string) => void }

let iframe: HTMLIFrameElement | null = null;
let widget: Widget | null = null;
let apiPromise: Promise<void> | null = null;
let cbs: ScCallbacks | null = null;
let pendingPlay = false;
let playTimer: ReturnType<typeof setTimeout> | null = null;

const trackUrlOf = (widgetUrl: string) => { try { return new URL(widgetUrl).searchParams.get('url') ?? widgetUrl; } catch { return widgetUrl; } };

function loadApi() {
  if (apiPromise) return apiPromise;
  apiPromise = new Promise<void>((resolve, reject) => {
    if (window.SC?.Widget) return resolve();
    const s = document.createElement('script');
    s.src = 'https://w.soundcloud.com/player/api.js';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => { apiPromise = null; reject(new Error('Не удалось загрузить плеер SoundCloud')); };
    document.head.appendChild(s);
  });
  return apiPromise;
}

/** The host component registers the iframe it renders. */
export function registerIframe(el: HTMLIFrameElement | null) { iframe = el; }
export function setCallbacks(c: ScCallbacks) { cbs = c; }

function bindWidget(w: Widget) {
  const E = window.SC!.Widget.Events;
  w.bind(E.READY, () => {
    useScHost.setState({ ready: true });
    w.getDuration((ms) => ms && cbs?.onDuration(ms));
    if (pendingPlay) { w.play(); armTapHint(); }
  });
  w.bind(E.PLAY, () => { clearTapHint(); useScHost.setState({ playing: true, needsTap: false }); w.getDuration((ms) => ms && cbs?.onDuration(ms)); cbs?.onPlay(); });
  w.bind(E.PAUSE, () => { useScHost.setState({ playing: false }); cbs?.onPause(); });
  w.bind(E.FINISH, () => { useScHost.setState({ playing: false }); cbs?.onFinish(); });
  w.bind(E.PLAY_PROGRESS, (e) => { if (e?.currentPosition != null) cbs?.onProgress(e.currentPosition); });
  w.bind(E.ERROR, () => cbs?.onError('SoundCloud не смог воспроизвести трек: он удалён, приватный или недоступен в вашей стране'));
}

// Mobile browsers may block programmatic start inside the iframe: then ask the user to tap ▶ in the widget.
function armTapHint() { clearTapHint(); playTimer = setTimeout(() => { if (!useScHost.getState().playing) useScHost.setState({ needsTap: true }); }, 2500); }
function clearTapHint() { if (playTimer) clearTimeout(playTimer); playTimer = null; }

export async function scLoad(widgetUrl: string, autoplay: boolean, volume: number) {
  const trackUrl = trackUrlOf(widgetUrl);
  pendingPlay = autoplay;
  useScHost.setState({ active: true, trackUrl, needsTap: false, playing: false });
  await loadApi();
  // wait for the host component to mount the iframe
  for (let i = 0; i < 50 && !iframe; i++) await new Promise((r) => setTimeout(r, 50));
  if (!iframe) { cbs?.onError('Плеер SoundCloud не загрузился'); return; }
  if (!widget) {
    iframe.src = widgetUrl;
    widget = window.SC!.Widget(iframe);
    bindWidget(widget);
  } else {
    useScHost.setState({ ready: false });
    widget.load(trackUrl, {
      auto_play: autoplay, show_artwork: true, visual: false, hide_related: true, show_comments: false, show_reposts: false, show_teaser: false, color: '#ff4d6d',
      callback: () => { useScHost.setState({ ready: true }); widget!.setVolume(Math.round(volume * 100)); widget!.getDuration((ms) => ms && cbs?.onDuration(ms)); if (autoplay) { widget!.play(); armTapHint(); } },
    });
  }
}
export function scPlay() {
  pendingPlay = true;
  // calling play() on an already playing widget makes iOS re-buffer (audible stutter)
  if (widget && useScHost.getState().ready && !useScHost.getState().playing) { widget.play(); armTapHint(); }
}
/** Fallback when PLAY_PROGRESS events are throttled (seen in iOS WebViews). */
export function scPosition(cb: (ms: number) => void) { widget?.getPosition((ms) => typeof ms === 'number' && cb(ms)); }
export function scPause() { pendingPlay = false; clearTapHint(); if (useScHost.getState().playing) widget?.pause(); }
export function scSeek(ms: number) { widget?.seekTo(ms); }
export function scVolume(v: number) { widget?.setVolume(Math.round(v * 100)); }
export function scDeactivate() { scPause(); useScHost.setState({ active: false, playing: false, needsTap: false }); }

export const isSoundCloud = (t: { kind: string; embed?: { provider?: string } | null } | null | undefined) => !!t && t.kind === 'embed' && t.embed?.provider === 'soundcloud';
