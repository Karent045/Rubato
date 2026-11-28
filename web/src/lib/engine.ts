'use client';
/**
 * Audio engine: two <audio> elements (A/B) for gapless crossfade, optional Web Audio analyser for
 * the visualizer, Media Session (lock screen / headphones controls), play tracking and sleep timer.
 * Lives outside React so playback never stops when navigating between pages.
 */
import { usePlayer } from '@/store/player';
import { api } from './api';
import type { Track } from './types';
import { isSoundCloud, scLoad, scPlay, scPause, scSeek, scVolume, scDeactivate, setCallbacks, useScHost, scPosition } from './soundcloud';

export const isIOS = () => typeof navigator !== 'undefined' && (/iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

class Engine {
  els: HTMLAudioElement[] = [];
  cur = 0;
  loadedId: string | null = null;
  loadedNonce = -1;
  fadingTo: { id: string; el: number } | null = null;
  ctx: AudioContext | null = null;
  analyser: AnalyserNode | null = null;
  private fadeTimer: number | null = null;
  private play: { id: number | null; trackId: string; listened: number; lastTick: number; pos: number; completed: boolean; pending?: Promise<number | null> } | null = null;
  private flushTimer: number | null = null;
  private lastPosPush = 0;
  private sleepFading = false;
  private sleepIv: number | null = null;
  private loadingAt = 0;
  started = false;
  mode: 'audio' | 'sc' = 'audio';

  init() {
    if (this.started || typeof window === 'undefined') return;
    this.started = true;
    for (let i = 0; i < 2; i++) {
      const a = new Audio();
      a.preload = 'auto';
      a.crossOrigin = 'anonymous';
      (a as any).playsInline = true;
      a.setAttribute('playsinline', '');
      this.bind(a, i);
      this.els.push(a);
    }
    usePlayer.setState({ seekHandler: (ms) => this.seek(ms) });
    this.applyVolume();          // the elements start at 1.0 — use the saved volume from the very first track
    (window as any).__rubato = { engine: this, player: usePlayer };   // read-only diagnostics (support / automated checks)
    setCallbacks({
      onPlay: () => { if (this.mode !== 'sc') return; usePlayer.setState({ playing: true, buffering: false, error: null }); this.startPlayRecord(); this.updateMediaSessionState(); },
      onPause: () => { if (this.mode !== 'sc') return; if (usePlayer.getState().playing) usePlayer.setState({ playing: false }); this.flush(); },
      onFinish: () => { if (this.mode !== 'sc') return; if (this.play) this.play.completed = true; this.flush(); usePlayer.getState().next(true); },
      onProgress: (ms) => { if (this.mode !== 'sc') return; if (this.play) this.play.pos = ms; const now = performance.now(); if (now - this.lastPosPush > 200) { this.lastPosPush = now; usePlayer.setState({ position: ms, buffering: false }); } },
      onDuration: (ms) => { if (this.mode === 'sc') usePlayer.setState({ duration: ms }); },
      onError: (msg) => { if (this.mode === 'sc') usePlayer.setState({ error: msg, playing: false, buffering: false }); },
    });
    usePlayer.subscribe((s, prev) => this.onState(s, prev));
    this.flushTimer = window.setInterval(() => this.tick(), 1000);
    this.setupMediaSession();
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') this.flush(); });
    window.addEventListener('pagehide', () => this.flush(true));
  }

  get el() { return this.els[this.cur]; }

  private bind(a: HTMLAudioElement, i: number) {
    const isCur = () => i === this.cur;
    a.addEventListener('timeupdate', () => {
      if (!isCur()) return;
      const now = performance.now();
      if (now - this.lastPosPush > 200) {
        this.lastPosPush = now;
        usePlayer.setState({ position: a.currentTime * 1000 });
      }
      this.maybeCrossfade();
    });
    a.addEventListener('durationchange', () => { if (isCur() && Number.isFinite(a.duration)) usePlayer.setState({ duration: a.duration * 1000 }); });
    a.addEventListener('waiting', () => isCur() && usePlayer.setState({ buffering: true }));
    a.addEventListener('playing', () => { if (isCur()) { (a as any)._retried = false; usePlayer.setState({ buffering: false, error: null }); this.startPlayRecord(); } });
    a.addEventListener('canplay', () => isCur() && usePlayer.setState({ buffering: false }));
    a.addEventListener('pause', () => { if (this.mode === 'sc' || performance.now() - this.loadingAt < 400) return; if (isCur() && !a.ended && usePlayer.getState().playing && !this.fadingTo) { /* external pause (headphones, OS) */ usePlayer.setState({ playing: false }); } });
    a.addEventListener('play', () => { if (this.mode === 'sc') return; if (isCur() && !usePlayer.getState().playing) usePlayer.setState({ playing: true }); });
    a.addEventListener('ended', () => {
      if (!isCur()) return;
      if (this.play) this.play.completed = true;
      this.flush();
      usePlayer.getState().next(true);
    });
    a.addEventListener('error', () => {
      if (!isCur() || !a.src) return;
      const code = a.error?.code;
      const t = usePlayer.getState().current();
      const fail = () => usePlayer.setState({ buffering: false, playing: false, error: code === 4 ? 'Не удалось воспроизвести: файл недоступен или ссылка устарела' : 'Ошибка воспроизведения. Проверьте соединение.' });
      // the signed link may have expired: quietly get a fresh one once. Resume only if the track
      // is supposed to be playing — never start music the user has paused.
      if (t && !(a as any)._retried) {
        (a as any)._retried = true;
        const at = usePlayer.getState().position / 1000;
        api<Track>(`/api/tracks/${t.id}`).then((fresh) => {
          if (usePlayer.getState().current()?.id !== t.id) return;
          if (!fresh.stream_url) return fail();
          usePlayer.getState().patchTrack(t.id, fresh);
          this.loadingAt = performance.now();
          a.src = fresh.stream_url;
          const seekTo = () => { try { a.currentTime = at; } catch { /* */ } a.removeEventListener('loadedmetadata', seekTo); };
          a.addEventListener('loadedmetadata', seekTo);
          usePlayer.setState({ error: null, buffering: usePlayer.getState().playing });
          if (usePlayer.getState().playing) this.safePlay(a);
        }).catch(fail);
        return;
      }
      fail();
    });
  }

  private onState(s: ReturnType<typeof usePlayer.getState>, p: ReturnType<typeof usePlayer.getState>) {
    const t = s.queue[s.index];
    if (s.loadNonce !== this.loadedNonce || (t && t.id !== this.loadedId && s.index !== p.index)) {
      this.loadedNonce = s.loadNonce;
      if (t) {
        if (this.fadingTo && this.fadingTo.id === t.id) { this.loadedId = t.id; } // crossfade already started this track
        else this.load(t, s.startAt, s.playing);
      }
    }
    if (s.playing !== p.playing) {
      if (this.mode === 'sc') { if (s.playing) scPlay(); else { scPause(); this.flush(); } }
      else if (s.playing) { this.ensureCtx(); this.resume(); } else { this.el.pause(); this.cancelFade(true); this.stopSleepFade(); this.flush(); }
      this.updateMediaSessionState();
    }
    if (s.volume !== p.volume || s.muted !== p.muted) { this.applyVolume(); if (this.mode === 'sc') scVolume(this.targetVolume()); }
    if (s.sleepAt !== p.sleepAt) { this.stopSleepFade(); this.sleepFading = false; }
  }

  private load(t: Track, startAtMs: number, autoplay: boolean) {
    this.cancelFade(false);
    this.flush();
    const a = this.el;
    (a as any)._retried = false;
    this.loadedId = t.id;
    if (isSoundCloud(t)) {
      this.mode = 'sc';
      for (const e of this.els) e.pause();
      usePlayer.setState({ duration: t.duration_ms || 0, position: startAtMs, buffering: autoplay });
      this.play = { id: null, trackId: t.id, listened: 0, lastTick: 0, pos: startAtMs, completed: false };
      scLoad(t.embed!.widget_url!, autoplay, this.targetVolume(), startAtMs);
      this.updateMediaSession(t);
      return;
    }
    if (this.mode === 'sc') { this.mode = 'audio'; scDeactivate(); }
    if (!t.stream_url) { usePlayer.setState({ playing: false, buffering: false, error: 'Этот трек нельзя воспроизвести' }); return; }
    this.loadingAt = performance.now();
    a.src = t.stream_url;
    a.currentTime = 0;
    if (startAtMs > 0) {
      const seekWhenReady = () => { a.currentTime = startAtMs / 1000; a.removeEventListener('loadedmetadata', seekWhenReady); };
      a.addEventListener('loadedmetadata', seekWhenReady);
    }
    this.applyVolume();
    usePlayer.setState({ duration: t.duration_ms, position: startAtMs, buffering: true });
    this.play = { id: null, trackId: t.id, listened: 0, lastTick: 0, pos: startAtMs, completed: false };
    if (autoplay) { this.ensureCtx(); this.safePlay(a); }
    this.updateMediaSession(t);
  }

  /** Play after Pause. If the element is broken (error / expired link / no source), reload the track instead of failing again. */
  private resume() {
    const a = this.el; const t = usePlayer.getState().current();
    if (!t) return;
    if (a.error || !a.src || a.networkState === HTMLMediaElement.NETWORK_NO_SOURCE) {
      const at = usePlayer.getState().position;
      api<Track>(`/api/tracks/${t.id}`).then((fresh) => {
        if (usePlayer.getState().current()?.id !== t.id || !usePlayer.getState().playing) return;
        usePlayer.getState().patchTrack(t.id, fresh);
        this.load({ ...t, ...fresh }, at, true);
      }).catch(() => usePlayer.setState({ playing: false, error: 'Трек сейчас недоступен' }));
      return;
    }
    usePlayer.setState({ error: null });
    this.applyVolume();
    this.safePlay(a);
  }

  private safePlay(a: HTMLAudioElement) {
    const p = a.play();
    p?.catch((e) => {
      if (e?.name === 'NotAllowedError') usePlayer.setState({ playing: false }); // autoplay blocked: wait for a tap
      else if (e?.name !== 'AbortError') usePlayer.setState({ playing: false, error: 'Не удалось начать воспроизведение' });
    });
  }

  seek(ms: number) {
    if (this.mode === 'sc') { scSeek(ms); return; }
    const a = this.el;
    if (!a.src) return;
    this.cancelFade(true);
    try { a.currentTime = ms / 1000; } catch { /* not seekable yet */ }
    if ('mediaSession' in navigator) try { navigator.mediaSession.setPositionState?.({ duration: a.duration || 0, position: ms / 1000, playbackRate: 1 }); } catch { /* */ }
  }

  // the slider is perceptual (loudness), the element gain is its square: fine control at low volume
  private targetVolume() { const s = usePlayer.getState(); return s.muted ? 0 : Math.min(1, s.volume * s.volume); }
  private applyVolume() { if (!this.fadingTo) for (const e of this.els) e.volume = this.targetVolume(); }

  /** Crossfade (not on iOS: Safari ignores element.volume). */
  private maybeCrossfade() {
    const s = usePlayer.getState();
    if (this.mode !== 'audio' || !s.crossfade || isIOS() || this.fadingTo || !s.playing || s.repeat === 'one' || s.sleepEndOfTrack) return;
    const a = this.el;
    if (!Number.isFinite(a.duration) || a.duration < s.crossfade * 2 + 2) return;
    const remaining = a.duration - a.currentTime;
    if (remaining > 30 && remaining < 31 && s.radio && s.index === s.queue.length - 1 && s.repeat === 'off') s.extendWithRadio();
    if (remaining > s.crossfade) return;
    const nxt = s.peekNext();
    if (!nxt || !nxt.stream_url) return;
    const from = this.cur, to = 1 - this.cur;
    const b = this.els[to];
    b.src = nxt.stream_url; b.currentTime = 0; b.volume = 0;
    this.fadingTo = { id: nxt.id, el: to };
    this.safePlay(b);
    if (this.play) this.play.completed = true;
    this.flush();
    const dur = Math.max(0.5, Math.min(s.crossfade, remaining)) * 1000;
    const t0 = performance.now();
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / dur);
      const v = this.targetVolume();
      this.els[from].volume = v * Math.cos(k * Math.PI / 2);
      b.volume = v * Math.sin(k * Math.PI / 2);
      if (k < 1 && this.fadingTo) this.fadeTimer = requestAnimationFrame(step);
      else { this.els[from].pause(); this.fadingTo = null; this.applyVolume(); }
    };
    // switch the "current" element now so UI/time reflect the incoming track
    this.cur = to;
    this.loadedId = nxt.id;
    this.play = { id: null, trackId: nxt.id, listened: 0, lastTick: 0, pos: 0, completed: false };
    usePlayer.getState().next(true);
    this.updateMediaSession(nxt);
    this.fadeTimer = requestAnimationFrame(step);
  }

  private cancelFade(keepCurrent: boolean) {
    if (!this.fadingTo) return;
    if (this.fadeTimer) cancelAnimationFrame(this.fadeTimer);
    const other = this.els[1 - this.cur];
    other.pause();
    this.fadingTo = null;
    if (keepCurrent) this.applyVolume();
  }

  // ---------- Web Audio analyser (visualizer) ----------
  ensureCtx() {
    if (this.ctx || isIOS() || typeof AudioContext === 'undefined') { this.ctx?.state === 'suspended' && this.ctx.resume(); return; }
    try {
      this.ctx = new AudioContext();
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 256;
      this.analyser.smoothingTimeConstant = 0.82;
      for (const e of this.els) this.ctx.createMediaElementSource(e).connect(this.analyser);
      this.analyser.connect(this.ctx.destination);
    } catch { this.ctx = null; this.analyser = null; }
  }

  // ---------- tracking ----------
  private startPlayRecord() {
    const p = this.play;
    if (!p || p.id !== null || p.pending) return;
    const s = usePlayer.getState();
    if (s.context?.type === 'game') return;      // «Угадай мелодию» snippets aren't listens
    p.pending = api<{ play_id: number }>('/api/plays', { body: { track_id: p.trackId, context_type: s.context?.type ?? null, context_id: s.context?.id ?? null } })
      .then((r) => { p.id = r.play_id; return r.play_id; }).catch(() => null);
    api('/api/me/now-playing', { body: { track_id: p.trackId } }).catch(() => {});
  }
  private tick() {
    const s = usePlayer.getState();
    const a = this.el;
    const actuallyPlaying = this.mode === 'sc' ? useScHost.getState().playing : !a.paused;
    if (this.mode === 'sc' && actuallyPlaying) scPosition((ms) => { if (this.play) this.play.pos = ms; if (Math.abs(usePlayer.getState().position - ms) > 900) usePlayer.setState({ position: ms }); });
    if (this.play && s.playing && actuallyPlaying) {
      this.play.listened += 1000;
      if (this.mode === 'audio') this.play.pos = a.currentTime * 1000;
      if (this.play.listened % 15000 === 0) this.flush();
    }
    // sleep timer
    if (this.mode === 'sc' && s.sleepAt && Date.now() >= s.sleepAt && s.playing) { usePlayer.setState({ playing: false, sleepAt: null }); return; }
    if (this.mode === 'audio' && s.sleepAt && Date.now() >= s.sleepAt - 4000 && !this.sleepFading && s.playing) {
      this.sleepFading = true;
      const start = a.volume; const t0 = Date.now();
      this.sleepIv = window.setInterval(() => {
        const k = Math.min(1, (Date.now() - t0) / 4000);
        a.volume = start * (1 - k);
        if (k >= 1) { this.stopSleepFade(); usePlayer.setState({ playing: false, sleepAt: null }); }
      }, 100);
    }
  }
  /** Ends a sleep-timer fade and restores the user's volume (also when the timer is cancelled mid-fade). */
  private stopSleepFade() { if (this.sleepIv) { clearInterval(this.sleepIv); this.sleepIv = null; this.applyVolume(); } }

  flush(beacon = false) {
    const p = this.play;
    if (!p || !p.id) return;
    const body = { listened_ms: Math.round(p.listened), position_ms: Math.round(p.pos), completed: p.completed };
    if (beacon) {
      // keepalive fetch survives page unload
      fetch(`/api/plays/${p.id}`, { method: 'PATCH', keepalive: true, headers: { 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('rb_token') ?? ''}` }, body: JSON.stringify(body) }).catch(() => {});
    } else api(`/api/plays/${p.id}`, { method: 'PATCH', body }).catch(() => {});
  }

  // ---------- Media Session ----------
  private setupMediaSession() {
    if (!('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const st = () => usePlayer.getState();
    const h: [MediaSessionAction, MediaSessionActionHandler][] = [
      ['play', () => st().setPlaying(true)], ['pause', () => st().setPlaying(false)],
      ['previoustrack', () => st().prev()], ['nexttrack', () => st().next()],
      ['seekto', (d) => d.seekTime != null && st().seek(d.seekTime * 1000)],
      ['seekbackward', () => st().seek(Math.max(0, st().position - 10000))], ['seekforward', () => st().seek(st().position + 10000)],
    ];
    for (const [a, f] of h) try { ms.setActionHandler(a, f); } catch { /* unsupported action */ }
  }
  private updateMediaSession(t: Track) {
    if (!('mediaSession' in navigator)) return;
    const art = t.cover_url ? [{ src: new URL(t.cover_url, location.href).href, sizes: '800x800', type: 'image/webp' }] : [];
    navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist, album: t.album ?? '', artwork: art });
  }
  private updateMediaSessionState() {
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = usePlayer.getState().playing ? 'playing' : 'paused';
  }
}

export const engine = new Engine();
