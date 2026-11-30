/**
 * Аудиодвижок. Перенесён из Rubato (web/src/lib/engine.ts, Karent045/Rubato):
 * два <audio> (A/B) для кроссфейда, Web Audio анализатор для визуализатора, Media Session
 * (медиаклавиши Windows), учёт прослушиваний, таймер сна. Живёт вне React, поэтому музыка
 * не прерывается при переходе между вкладками Clip Farm.
 * Изменения: без SoundCloud-режима, запросы через прокси Clip Farm.
 */
import { rb } from "./api";
import { usePlayer } from "./player";
import type { Track } from "./types";

class Engine {
  els: HTMLAudioElement[] = [];
  cur = 0;
  loadedId: string | null = null;
  loadedNonce = -1;
  fadingTo: { id: string; el: number } | null = null;
  ctx: AudioContext | null = null;
  analyser: AnalyserNode | null = null;
  private fadeTimer: number | null = null;
  private play: { id: number | null; trackId: string; listened: number; pos: number; completed: boolean; pending?: Promise<number | null> } | null = null;
  private lastPosPush = 0;
  private sleepFading = false;
  private sleepIv: number | null = null;
  private loadingAt = 0;
  started = false;

  init() {
    if (this.started || typeof window === "undefined") return;
    this.started = true;
    for (let i = 0; i < 2; i++) {
      const a = new Audio();
      a.preload = "auto";
      a.crossOrigin = "anonymous"; // медиа идёт через бэкенд Clip Farm с CORS → работает анализатор
      this.bind(a, i);
      this.els.push(a);
    }
    usePlayer.setState({ seekHandler: (ms) => this.seek(ms) });
    this.applyVolume();
    usePlayer.subscribe((s, prev) => this.onState(s, prev));
    window.setInterval(() => this.tick(), 1000);
    this.setupMediaSession();
    window.addEventListener("pagehide", () => this.flush());
  }

  get el() {
    return this.els[this.cur];
  }

  private bind(a: HTMLAudioElement, i: number) {
    const isCur = () => i === this.cur;
    a.addEventListener("timeupdate", () => {
      if (!isCur()) return;
      const now = performance.now();
      if (now - this.lastPosPush > 200) {
        this.lastPosPush = now;
        usePlayer.setState({ position: a.currentTime * 1000 });
      }
      this.maybeCrossfade();
    });
    a.addEventListener("durationchange", () => {
      if (isCur() && Number.isFinite(a.duration)) usePlayer.setState({ duration: a.duration * 1000 });
    });
    a.addEventListener("waiting", () => isCur() && usePlayer.setState({ buffering: true }));
    a.addEventListener("playing", () => {
      if (isCur()) {
        (a as HTMLAudioElement & { _retried?: boolean })._retried = false;
        usePlayer.setState({ buffering: false, error: null });
        this.startPlayRecord();
      }
    });
    a.addEventListener("canplay", () => isCur() && usePlayer.setState({ buffering: false }));
    a.addEventListener("pause", () => {
      if (performance.now() - this.loadingAt < 400) return;
      if (isCur() && !a.ended && usePlayer.getState().playing && !this.fadingTo) usePlayer.setState({ playing: false });
    });
    a.addEventListener("play", () => {
      if (isCur() && !usePlayer.getState().playing) usePlayer.setState({ playing: true });
    });
    a.addEventListener("ended", () => {
      if (!isCur()) return;
      if (this.play) this.play.completed = true;
      this.flush();
      usePlayer.getState().next(true);
    });
    a.addEventListener("error", () => {
      if (!isCur() || !a.src) return;
      const el = a as HTMLAudioElement & { _retried?: boolean };
      const code = a.error?.code;
      const t = usePlayer.getState().current();
      const fail = () =>
        usePlayer.setState({
          buffering: false,
          playing: false,
          error: code === 4 ? "Не удалось воспроизвести: файл недоступен или ссылка устарела" : "Ошибка воспроизведения. Проверьте соединение.",
        });
      // подписанная ссылка могла истечь: один раз тихо берём свежую
      if (t && !el._retried) {
        el._retried = true;
        const at = usePlayer.getState().position / 1000;
        rb<Track>(`/api/tracks/${t.id}`)
          .then((fresh) => {
            if (usePlayer.getState().current()?.id !== t.id) return;
            if (!fresh.stream_url) return fail();
            usePlayer.getState().patchTrack(t.id, fresh);
            this.loadingAt = performance.now();
            a.src = fresh.stream_url;
            const seekTo = () => {
              try {
                a.currentTime = at;
              } catch {
                /* ещё не готов */
              }
              a.removeEventListener("loadedmetadata", seekTo);
            };
            a.addEventListener("loadedmetadata", seekTo);
            usePlayer.setState({ error: null, buffering: usePlayer.getState().playing });
            if (usePlayer.getState().playing) this.safePlay(a);
          })
          .catch(fail);
        return;
      }
      fail();
    });
  }

  private onState(s: ReturnType<typeof usePlayer.getState>, p: ReturnType<typeof usePlayer.getState>) {
    const t = s.queue[s.index];
    if (s.index < 0 && p.index >= 0) {
      for (const e of this.els) {
        e.pause();
        e.removeAttribute("src");
      }
      this.flush();
      this.loadedId = null;
      return;
    }
    if (s.loadNonce !== this.loadedNonce || (t && t.id !== this.loadedId && s.index !== p.index)) {
      this.loadedNonce = s.loadNonce;
      if (t) {
        if (this.fadingTo && this.fadingTo.id === t.id) this.loadedId = t.id;
        else this.load(t, s.startAt, s.playing);
      }
    }
    if (s.playing !== p.playing) {
      if (s.playing) {
        this.ensureCtx();
        this.resume();
      } else {
        this.el.pause();
        this.cancelFade(true);
        this.stopSleepFade();
        this.flush();
      }
      this.updateMediaSessionState();
    }
    if (s.volume !== p.volume || s.muted !== p.muted) this.applyVolume();
    if (s.sleepAt !== p.sleepAt) {
      this.stopSleepFade();
      this.sleepFading = false;
    }
  }

  private load(t: Track, startAtMs: number, autoplay: boolean) {
    this.cancelFade(false);
    this.flush();
    const a = this.el;
    (a as HTMLAudioElement & { _retried?: boolean })._retried = false;
    this.loadedId = t.id;
    if (!t.stream_url) {
      usePlayer.setState({ playing: false, buffering: false, error: "Этот трек нельзя воспроизвести" });
      return;
    }
    this.loadingAt = performance.now();
    a.src = t.stream_url;
    a.currentTime = 0;
    if (startAtMs > 0) {
      const seekWhenReady = () => {
        a.currentTime = startAtMs / 1000;
        a.removeEventListener("loadedmetadata", seekWhenReady);
      };
      a.addEventListener("loadedmetadata", seekWhenReady);
    }
    this.applyVolume();
    usePlayer.setState({ duration: t.duration_ms, position: startAtMs, buffering: true });
    this.play = { id: null, trackId: t.id, listened: 0, pos: startAtMs, completed: false };
    if (autoplay) {
      this.ensureCtx();
      this.safePlay(a);
    }
    this.updateMediaSession(t);
  }

  private resume() {
    const a = this.el;
    const t = usePlayer.getState().current();
    if (!t) return;
    if (a.error || !a.src || a.networkState === HTMLMediaElement.NETWORK_NO_SOURCE) {
      const at = usePlayer.getState().position;
      rb<Track>(`/api/tracks/${t.id}`)
        .then((fresh) => {
          if (usePlayer.getState().current()?.id !== t.id || !usePlayer.getState().playing) return;
          usePlayer.getState().patchTrack(t.id, fresh);
          this.load({ ...t, ...fresh }, at, true);
        })
        .catch(() => usePlayer.setState({ playing: false, error: "Трек сейчас недоступен" }));
      return;
    }
    usePlayer.setState({ error: null });
    this.applyVolume();
    this.safePlay(a);
  }

  private safePlay(a: HTMLAudioElement) {
    a.play()?.catch((e) => {
      if (e?.name === "NotAllowedError") usePlayer.setState({ playing: false });
      else if (e?.name !== "AbortError") usePlayer.setState({ playing: false, error: "Не удалось начать воспроизведение" });
    });
  }

  seek(ms: number) {
    const a = this.el;
    if (!a.src) return;
    this.cancelFade(true);
    try {
      a.currentTime = ms / 1000;
    } catch {
      /* ещё нельзя перематывать */
    }
    try {
      navigator.mediaSession?.setPositionState?.({ duration: a.duration || 0, position: ms / 1000, playbackRate: 1 });
    } catch {
      /* */
    }
  }

  // ползунок — по громкости на слух, усиление элемента — квадрат (точнее на тихой громкости)
  private targetVolume() {
    const s = usePlayer.getState();
    return s.muted ? 0 : Math.min(1, s.volume * s.volume);
  }
  private applyVolume() {
    if (!this.fadingTo) for (const e of this.els) e.volume = this.targetVolume();
  }

  private maybeCrossfade() {
    const s = usePlayer.getState();
    if (!s.crossfade || this.fadingTo || !s.playing || s.repeat === "one" || s.sleepEndOfTrack) return;
    const a = this.el;
    if (!Number.isFinite(a.duration) || a.duration < s.crossfade * 2 + 2) return;
    const remaining = a.duration - a.currentTime;
    if (remaining > 30 && remaining < 31 && s.radio && s.index === s.queue.length - 1 && s.repeat === "off") s.extendWithRadio();
    if (remaining > s.crossfade) return;
    const nxt = s.peekNext();
    if (!nxt || !nxt.stream_url) return;
    const from = this.cur;
    const to = 1 - this.cur;
    const b = this.els[to];
    b.src = nxt.stream_url;
    b.currentTime = 0;
    b.volume = 0;
    this.fadingTo = { id: nxt.id, el: to };
    this.safePlay(b);
    if (this.play) this.play.completed = true;
    this.flush();
    const dur = Math.max(0.5, Math.min(s.crossfade, remaining)) * 1000;
    const t0 = performance.now();
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / dur);
      const v = this.targetVolume();
      this.els[from].volume = v * Math.cos((k * Math.PI) / 2); // равномощная кривая
      b.volume = v * Math.sin((k * Math.PI) / 2);
      if (k < 1 && this.fadingTo) this.fadeTimer = requestAnimationFrame(step);
      else {
        this.els[from].pause();
        this.fadingTo = null;
        this.applyVolume();
      }
    };
    this.cur = to;
    this.loadedId = nxt.id;
    this.play = { id: null, trackId: nxt.id, listened: 0, pos: 0, completed: false };
    usePlayer.getState().next(true);
    this.updateMediaSession(nxt);
    this.fadeTimer = requestAnimationFrame(step);
  }

  private cancelFade(keepCurrent: boolean) {
    if (!this.fadingTo) return;
    if (this.fadeTimer) cancelAnimationFrame(this.fadeTimer);
    this.els[1 - this.cur].pause();
    this.fadingTo = null;
    if (keepCurrent) this.applyVolume();
  }

  ensureCtx() {
    if (this.ctx || typeof AudioContext === "undefined") {
      if (this.ctx?.state === "suspended") this.ctx.resume();
      return;
    }
    try {
      this.ctx = new AudioContext();
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 128;
      this.analyser.smoothingTimeConstant = 0.8;
      for (const e of this.els) this.ctx.createMediaElementSource(e).connect(this.analyser);
      this.analyser.connect(this.ctx.destination);
    } catch {
      this.ctx = null;
      this.analyser = null;
    }
  }

  // ---------- учёт прослушиваний ----------
  private startPlayRecord() {
    const p = this.play;
    if (!p || p.id !== null || p.pending) return;
    const s = usePlayer.getState();
    p.pending = rb<{ play_id: number }>("/api/plays", {
      body: { track_id: p.trackId, context_type: s.context?.type ?? null, context_id: s.context?.id ?? null },
    })
      .then((r) => {
        p.id = r.play_id;
        return r.play_id;
      })
      .catch(() => null);
    rb("/api/me/now-playing", { body: { track_id: p.trackId } }).catch(() => {});
  }

  private tick() {
    const s = usePlayer.getState();
    const a = this.el;
    if (this.play && s.playing && !a.paused) {
      this.play.listened += 1000;
      this.play.pos = a.currentTime * 1000;
      if (this.play.listened % 15000 === 0) this.flush();
    }
    if (s.sleepAt && Date.now() >= s.sleepAt - 4000 && !this.sleepFading && s.playing) {
      this.sleepFading = true;
      const start = a.volume;
      const t0 = Date.now();
      this.sleepIv = window.setInterval(() => {
        const k = Math.min(1, (Date.now() - t0) / 4000);
        a.volume = start * (1 - k);
        if (k >= 1) {
          this.stopSleepFade();
          usePlayer.setState({ playing: false, sleepAt: null });
        }
      }, 100);
    }
  }
  private stopSleepFade() {
    if (this.sleepIv) {
      clearInterval(this.sleepIv);
      this.sleepIv = null;
      this.applyVolume();
    }
  }

  flush() {
    const p = this.play;
    if (!p || !p.id) return;
    rb(`/api/plays/${p.id}`, {
      method: "PATCH",
      body: { listened_ms: Math.round(p.listened), position_ms: Math.round(p.pos), completed: p.completed },
    }).catch(() => {});
  }

  // ---------- Media Session (медиаклавиши, панель Windows) ----------
  private setupMediaSession() {
    if (!("mediaSession" in navigator)) return;
    const ms = navigator.mediaSession;
    const st = () => usePlayer.getState();
    const h: [MediaSessionAction, MediaSessionActionHandler][] = [
      ["play", () => st().setPlaying(true)],
      ["pause", () => st().setPlaying(false)],
      ["previoustrack", () => st().prev()],
      ["nexttrack", () => st().next()],
      ["seekto", (d) => d.seekTime != null && st().seek(d.seekTime * 1000)],
    ];
    for (const [act, f] of h)
      try {
        ms.setActionHandler(act, f);
      } catch {
        /* не поддерживается */
      }
  }
  private updateMediaSession(t: Track) {
    if (!("mediaSession" in navigator)) return;
    const art = t.cover_url ? [{ src: t.cover_url, sizes: "800x800", type: "image/webp" }] : [];
    navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist, album: t.album ?? "", artwork: art });
  }
  private updateMediaSessionState() {
    if ("mediaSession" in navigator) navigator.mediaSession.playbackState = usePlayer.getState().playing ? "playing" : "paused";
  }
}

export const engine = new Engine();
