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
  getDuration: (cb: (ms: number) => void) => void; getPosition: (cb: (ms: number) => void) => void; isPaused: (cb: (p: boolean) => void) => void;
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
// the user's volume (0..1 gain) — the widget forgets it on every load, so it is re-applied on READY / load / PLAY
let currentVolume = 1;
// where to start the next loaded track (Listening Together joins mid-song); applied on the first PLAY
let pendingSeek = 0;
const applyVol = () => { try { widget?.setVolume(Math.round(currentVolume * 100)); } catch { /* */ } };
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
    s.onerror = () => { apiPromise = null; reject(new Error('Не удалось загрузить плеер')); };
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
    applyVol();
    w.getDuration((ms) => ms && cbs?.onDuration(ms));
    if (pendingPlay) { w.play(); armTapHint(); }
  });
  w.bind(E.PLAY, () => { applyVol(); if (pendingSeek > 0) { const at = pendingSeek; pendingSeek = 0; w.seekTo(at); } clearTapHint(); useScHost.setState({ playing: true, needsTap: false }); w.getDuration((ms) => ms && cbs?.onDuration(ms)); cbs?.onPlay(); });
  w.bind(E.PAUSE, () => { useScHost.setState({ playing: false }); cbs?.onPause(); });
  w.bind(E.FINISH, () => { useScHost.setState({ playing: false }); cbs?.onFinish(); });
  w.bind(E.PLAY_PROGRESS, (e) => { if (e?.currentPosition != null) cbs?.onProgress(e.currentPosition); });
  w.bind(E.ERROR, () => cbs?.onError('Трек недоступен: он удалён, закрыт автором или недоступен в вашей стране'));
}

// Mobile browsers may block programmatic start inside the iframe: then ask the user to tap ▶ in the widget.
function armTapHint() { clearTapHint(); playTimer = setTimeout(() => { if (!useScHost.getState().playing) useScHost.setState({ needsTap: true }); }, 2500); }
function clearTapHint() { if (playTimer) clearTimeout(playTimer); playTimer = null; }

export async function scLoad(widgetUrl: string, autoplay: boolean, volume: number, startAtMs = 0) {
  const trackUrl = trackUrlOf(widgetUrl);
  pendingPlay = autoplay;
  currentVolume = volume;
  pendingSeek = startAtMs > 1000 ? startAtMs : 0;
  useScHost.setState({ active: true, trackUrl, needsTap: false, playing: false });
  await loadApi();
  // wait for the host component to mount the iframe
  for (let i = 0; i < 50 && !iframe; i++) await new Promise((r) => setTimeout(r, 50));
  if (!iframe) { cbs?.onError('Плеер не загрузился, попробуйте ещё раз'); return; }
  if (!widget) {
    iframe.src = widgetUrl;
    widget = window.SC!.Widget(iframe);
    bindWidget(widget);
  } else {
    useScHost.setState({ ready: false });
    widget.load(trackUrl, {
      auto_play: autoplay, show_artwork: true, visual: false, hide_related: true, show_comments: false, show_reposts: false, show_teaser: false, color: '#ff4d6d',
      // pendingPlay, not `autoplay`: the user may have pressed Play/Pause while the track was loading
      callback: () => { useScHost.setState({ ready: true }); applyVol(); widget!.getDuration((ms) => ms && cbs?.onDuration(ms)); if (pendingPlay) { widget!.play(); armTapHint(); } },
    });
  }
}
export function scPlay() {
  pendingPlay = true;
  if (!widget || !useScHost.getState().ready) return;     // READY / load callback will start it
  // ask the widget itself: our "playing" flag can be stale (the widget pauses on its own when the app is
  // backgrounded or the iframe reloads). Calling play() on a playing widget makes iOS re-buffer, so only if paused.
  widget.isPaused((paused) => { if (paused && pendingPlay) { applyVol(); widget!.play(); armTapHint(); } else if (!paused) useScHost.setState({ playing: true }); });
}
/** Fallback when PLAY_PROGRESS events are throttled (seen in iOS WebViews). */
export function scPosition(cb: (ms: number) => void) { widget?.getPosition((ms) => typeof ms === 'number' && cb(ms)); }
export function scPause() {
  pendingPlay = false; clearTapHint();
  if (!widget) return;
  widget.isPaused((paused) => { if (!paused && !pendingPlay) widget!.pause(); else if (paused) useScHost.setState({ playing: false }); });
}
export function scSeek(ms: number) { widget?.seekTo(ms); }
export function scVolume(v: number) { currentVolume = v; applyVol(); }
export function scDeactivate() { scPause(); useScHost.setState({ active: false, playing: false, needsTap: false }); }

export const isSoundCloud = (t: { kind: string; embed?: { provider?: string } | null } | null | undefined) => !!t && t.kind === 'embed' && t.embed?.provider === 'soundcloud';
