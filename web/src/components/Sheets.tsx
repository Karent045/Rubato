'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { clsx } from 'clsx';
import {
  Check, Copy, Disc3, Flag, Globe, Heart, Image as ImageIcon, Library, Link as LinkIcon, ListEnd, ListPlus, Lock, Minus, Pencil,
  Plus, Quote, Send, Share2, Trash2, User, EyeOff, Moon, X, Loader2,
} from 'lucide-react';
import { Sheet, MenuItem } from './Sheet';
import { Cover, Spinner, Toggle } from './ui';
import { PlaylistCover } from './Cards';
import { useUI, toast, toastError } from '@/store/ui';
import { usePlayer } from '@/store/player';
import { api, invalidate, useApi } from '@/lib/api';
import { toggleFavorite, saveToLibrary, removeFromLibrary, deleteTrack } from '@/lib/actions';
import { shareToTelegram, inTelegram, haptic } from '@/lib/telegram';
import { sharePicture, storySupported, trackStory } from '@/lib/story';
import { isIOS } from '@/lib/engine';
import { VIS_LABEL, tracksWord, fmtBytes, fmtTime } from '@/lib/format';
import type { Mood, Playlist, Track, Visibility } from '@/lib/types';

export function Sheets() {
  const sheet = useUI((s) => s.sheet);
  const close = useUI((s) => s.close);
  return (
    <>
      <Sheet open={sheet?.type === 'track-menu'} onClose={close} title={sheet?.type === 'track-menu' ? <TrackHead t={sheet.track} /> : null}>
        {sheet?.type === 'track-menu' && <TrackMenu {...sheet} />}
      </Sheet>
      <Sheet open={sheet?.type === 'add-to-playlist'} onClose={close} title="Добавить в плей-лист">
        {sheet?.type === 'add-to-playlist' && <AddToPlaylist tracks={sheet.tracks} />}
      </Sheet>
      <Sheet open={sheet?.type === 'share'} onClose={close} title="Поделиться">
        {sheet?.type === 'share' && <Share {...sheet} />}
      </Sheet>
      <Sheet open={sheet?.type === 'edit-track'} onClose={close} title="Редактировать композицию">
        {sheet?.type === 'edit-track' && <EditTrack track={sheet.track} />}
      </Sheet>
      <Sheet open={sheet?.type === 'playlist-form'} onClose={close} title={sheet?.type === 'playlist-form' && sheet.playlist ? 'Изменить плей-лист' : sheet?.type === 'playlist-form' && sheet.kind === 'collection' ? 'Новая коллекция' : 'Новый плей-лист'}>
        {sheet?.type === 'playlist-form' && <PlaylistForm {...sheet} />}
      </Sheet>
      <Sheet open={sheet?.type === 'sleep'} onClose={close} title="Таймер сна">{sheet?.type === 'sleep' && <SleepTimer />}</Sheet>
      <Sheet open={sheet?.type === 'report'} onClose={close} title="Пожаловаться">{sheet?.type === 'report' && <Report track={sheet.track} />}</Sheet>
      <Sheet open={sheet?.type === 'lyrics-edit'} onClose={close} title="Текст песни" wide>{sheet?.type === 'lyrics-edit' && <LyricsEdit {...sheet} />}</Sheet>
    </>
  );
}

function TrackHead({ t }: { t: Track }) {
  return <div className="flex items-center gap-3"><Cover src={t.cover_url} seed={t.id} className="h-11 w-11" rounded="rounded-xl" /><div className="min-w-0"><div className="truncate text-base">{t.title}</div><div className="truncate font-sans text-sm font-normal text-fog">{t.artist}</div></div></div>;
}

function TrackMenu({ track: t, playlistId, entryId, onRemoved }: { track: Track; playlistId?: string; entryId?: number; onRemoved?: () => void }) {
  const { close, open } = useUI.getState();
  const router = useRouter();
  const p = usePlayer.getState();
  const go = (href: string) => { close(); p.setFull(false); router.push(href); };
  const ready = t.status === 'ready';
  const audio = t.kind === 'audio';
  return (
    <div className="pb-2">
      {ready && audio && <>
        <MenuItem icon={<ListPlus className="h-5 w-5" />} label="Играть следующим" onClick={() => { p.playNext(t); toast('Будет играть следующим'); close(); }} />
        <MenuItem icon={<ListEnd className="h-5 w-5" />} label="Добавить в очередь" onClick={() => { p.addToQueue([t]); toast('Добавлено в очередь'); close(); }} />
        <MenuItem icon={<Heart className={clsx('h-5 w-5', t.is_favorite && 'fill-ember text-ember')} />} label={t.is_favorite ? 'Убрать из любимых' : 'В любимые'} onClick={() => { toggleFavorite(t); close(); }} />
        {t.can_save && <MenuItem icon={<Disc3 className="h-5 w-5" />} label="Добавить в плей-лист" onClick={() => open({ type: 'add-to-playlist', tracks: [t] })} />}
      </>}
      {!t.is_owner && t.can_save && !t.in_library && ready && <MenuItem icon={<Library className="h-5 w-5" />} label="Сохранить в мою библиотеку" onClick={() => { saveToLibrary(t); close(); }} />}
      {!t.is_owner && t.in_library && <MenuItem icon={<Minus className="h-5 w-5" />} label="Убрать из библиотеки" onClick={() => { removeFromLibrary(t, () => onRemoved?.()); close(); }} />}
      {playlistId && entryId != null && <MenuItem icon={<X className="h-5 w-5" />} label="Убрать из плей-листа" onClick={async () => {
        try { await api(`/api/playlists/${playlistId}/tracks/${entryId}`, { method: 'DELETE' }); invalidate(`/api/playlists`); toast('Убрано из плей-листа'); onRemoved?.(); } catch (e) { toastError(e); }
        close();
      }} />}
      {t.share && <MenuItem icon={<Share2 className="h-5 w-5" />} label="Поделиться" onClick={() => open({ type: 'share', kind: 'track', title: t.title, subtitle: t.artist, links: t.share!, cover: t.cover_url })} />}
      <MenuItem icon={<Disc3 className="h-5 w-5" />} label="Страница композиции" onClick={() => go(`/track/${t.id}`)} />
      <MenuItem icon={<User className="h-5 w-5" />} label={`Исполнитель: ${t.artist}`} onClick={() => go(`/artist/${encodeURIComponent(t.artist)}`)} />
      {t.is_owner && <>
        <MenuItem icon={<Pencil className="h-5 w-5" />} label="Редактировать" hint="Название, обложка, доступ, настроение" onClick={() => open({ type: 'edit-track', track: t })} />
        {audio && <MenuItem icon={<Quote className="h-5 w-5" />} label="Текст песни" onClick={async () => {
          const l = await api<{ plain: string | null }>(`/api/tracks/${t.id}/lyrics`).catch(() => ({ plain: '' }));
          open({ type: 'lyrics-edit', track: t, initial: l.plain ?? '' });
        }} />}
        <MenuItem danger icon={<Trash2 className="h-5 w-5" />} label="Удалить композицию" onClick={async () => {
          if (!confirm(`Удалить «${t.title}»? Файл будет удалён без возможности восстановления.`)) return;
          try { await deleteTrack(t); onRemoved?.(); close(); } catch (e) { toastError(e); }
        }} />
      </>}
      {!t.is_owner && <MenuItem icon={<Flag className="h-5 w-5" />} label="Пожаловаться" onClick={() => open({ type: 'report', track: t })} />}
    </div>
  );
}

function AddToPlaylist({ tracks }: { tracks: Track[] }) {
  const { data, loading } = useApi<{ items: Playlist[] }>('/api/playlists');
  const { open, close } = useUI.getState();
  const [busy, setBusy] = useState<string | null>(null);
  const add = async (p: Playlist) => {
    setBusy(p.id);
    try {
      const r = await api<{ added: number }>(`/api/playlists/${p.id}/tracks`, { body: { track_ids: tracks.map((t) => t.id) } });
      invalidate('/api/playlists'); invalidate('/api/home'); haptic('success');
      toast(r.added ? `Добавлено в «${p.title}»` : `Уже есть в «${p.title}»`, r.added ? 'ok' : 'info');
      close();
    } catch (e) { toastError(e); } finally { setBusy(null); }
  };
  return (
    <div className="pb-2">
      <MenuItem icon={<Plus className="h-5 w-5 text-ember" />} label="Новый плей-лист" onClick={() => open({ type: 'playlist-form', addTracks: tracks.map((t) => t.id) })} />
      {loading && <div className="py-6 text-center"><Spinner /></div>}
      {data?.items.map((p) => (
        <button key={p.id} onClick={() => add(p)} disabled={!!busy} className="flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left hover:bg-white/[0.05]">
          <PlaylistCover p={p} className="h-12 w-12 !rounded-xl" />
          <div className="min-w-0 flex-1"><div className="truncate font-semibold">{p.title}</div><div className="text-xs text-fog">{p.kind === 'collection' ? 'Коллекция · ' : ''}{tracksWord(p.track_count)}</div></div>
          {busy === p.id ? <Spinner className="h-5 w-5" /> : p.visibility === 'private' ? <Lock className="h-4 w-4 text-fog-500" /> : null}
        </button>
      ))}
    </div>
  );
}

function Share({ title, subtitle, links, kind, cover }: { title: string; subtitle?: string; links: { telegram: string; web: string }; kind: string; cover?: string | null }) {
  const [copied, setCopied] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const story = async (mode: 'story' | 'file') => {
    setBusy(true);
    try { const c = await trackStory({ title, artist: subtitle ?? '', cover_url: cover ?? null }); await sharePicture(c, { mode, filename: 'rubato-track.png', title, text: `🎧 ${title}${subtitle ? ` — ${subtitle}` : ''}`, link: { url: links.telegram, name: 'Слушать в Rubato' } }); }
    finally { setBusy(false); }
  };
  const copy = async (s: string, k: string) => {
    try { await navigator.clipboard.writeText(s); } catch {
      const ta = document.createElement('textarea'); ta.value = s; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
    }
    setCopied(k); haptic('success'); setTimeout(() => setCopied(null), 1800);
  };
  const text = kind === 'track' ? `🎵 ${title}${subtitle ? ` — ${subtitle}` : ''}` : kind === 'playlist' ? `💿 Плей-лист «${title}»` : kind === 'room' ? '🎧 Давай слушать музыку вместе!' : `👤 Мой музыкальный профиль`;
  return (
    <div className="space-y-3 pb-2">
      <div className="rounded-2xl bg-white/[0.04] p-4"><div className="font-semibold">{title}</div>{subtitle && <div className="text-sm text-fog">{subtitle}</div>}</div>
      <button onClick={() => shareToTelegram(links.telegram, text)} className="btn-primary w-full h-12"><Send className="h-5 w-5" />Отправить в Telegram</button>
      {kind === 'track' && (
        <button disabled={busy} onClick={() => story(storySupported() ? 'story' : 'file')} className="btn-ghost w-full h-12">
          {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <span className="text-lg leading-none">📸</span>}{storySupported() ? 'В историю Telegram' : 'Картинка для сторис'}
        </button>
      )}
      {!inTelegram() && typeof navigator !== 'undefined' && 'share' in navigator && (
        <button onClick={() => navigator.share({ title, text, url: links.web }).catch(() => {})} className="btn-ghost w-full"><Share2 className="h-5 w-5" />Поделиться…</button>
      )}
      <LinkRow label="Ссылка Telegram" value={links.telegram} copied={copied === 'tg'} onCopy={() => copy(links.telegram, 'tg')} />
      <LinkRow label="Ссылка для браузера" value={links.web} copied={copied === 'web'} onCopy={() => copy(links.web, 'web')} />
      {kind === 'track' && <p className="px-1 text-xs text-fog">Приватные композиции по ссылке не откроются — сделайте трек «по ссылке» или публичным в настройках композиции.</p>}
    </div>
  );
}
function LinkRow({ label, value, copied, onCopy }: { label: string; value: string; copied: boolean; onCopy: () => void }) {
  return (
    <button onClick={onCopy} className="flex w-full items-center gap-3 rounded-2xl border border-white/[0.07] px-4 py-3 text-left hover:bg-white/[0.04]">
      <LinkIcon className="h-4 w-4 shrink-0 text-fog" />
      <div className="min-w-0 flex-1"><div className="text-xs text-fog">{label}</div><div className="truncate text-sm font-semibold">{value}</div></div>
      {copied ? <Check className="h-5 w-5 text-ember" /> : <Copy className="h-5 w-5 text-fog" />}
    </button>
  );
}

export function VisibilityPicker({ value, onChange, embed }: { value: Visibility; onChange: (v: Visibility) => void; embed?: boolean }) {
  const opts: { v: Visibility; icon: React.ReactNode; hint: string }[] = [
    { v: 'private', icon: <Lock className="h-4 w-4" />, hint: 'Только вы' },
    { v: 'unlisted', icon: <EyeOff className="h-4 w-4" />, hint: 'Все, у кого есть ссылка' },
    { v: 'public', icon: <Globe className="h-4 w-4" />, hint: 'В поиске и рекомендациях' },
  ];
  return (
    <div className="grid grid-cols-3 gap-2">
      {opts.map((o) => (
        <button type="button" key={o.v} disabled={embed && o.v !== 'private'} onClick={() => onChange(o.v)}
          className={clsx('rounded-2xl border p-3 text-left transition disabled:opacity-40', value === o.v ? 'border-ember/50 bg-ember/10' : 'border-white/[0.07] bg-white/[0.03] hover:bg-white/[0.06]')}>
          <div className="flex items-center gap-1.5 text-sm font-semibold">{o.icon}{VIS_LABEL[o.v]}</div>
          <div className="mt-1 text-[11px] leading-tight text-fog">{o.hint}</div>
        </button>
      ))}
    </div>
  );
}

export function MoodPicker({ value, onChange }: { value: string | null; onChange: (v: string | null) => void }) {
  const { data } = useApi<Mood[]>('/api/moods');
  return (
    <div className="flex flex-wrap gap-2">
      <button type="button" onClick={() => onChange(null)} className={clsx('chip', !value && 'chip-active')}>Без вайба</button>
      {data?.map((m) => <button type="button" key={m.id} onClick={() => onChange(m.id)} className={clsx('chip', value === m.id && 'chip-active')}>{m.emoji ? `${m.emoji} ` : ''}{m.title}</button>)}
    </div>
  );
}

function EditTrack({ track }: { track: Track }) {
  const [f, setF] = useState({ title: track.title, artist: track.artist, album: track.album ?? '', genre: track.genre ?? '', mood: track.mood, visibility: track.visibility, allow_save: track.allow_save });
  const [busy, setBusy] = useState(false);
  const [cover, setCover] = useState(track.cover_url);
  const file = useRef<HTMLInputElement>(null);
  const close = useUI((s) => s.close);
  const save = async () => {
    setBusy(true);
    try {
      const t = await api<Track>(`/api/tracks/${track.id}`, { method: 'PATCH', body: { ...f, album: f.album || null, genre: f.genre || null } });
      usePlayer.getState().patchTrack(t.id, t);
      invalidate('/api/'); toast('Сохранено'); close();
    } catch (e) { toastError(e); } finally { setBusy(false); }
  };
  const uploadCover = async (fl: File) => {
    const fd = new FormData(); fd.append('file', fl);
    try { const t = await api<Track>(`/api/tracks/${track.id}/cover`, { form: fd }); setCover(t.cover_url); usePlayer.getState().patchTrack(t.id, { cover_url: t.cover_url }); invalidate('/api/'); toast('Обложка обновлена'); }
    catch (e) { toastError(e); }
  };
  return (
    <div className="space-y-4 pb-2">
      <div className="flex items-center gap-4">
        <button type="button" onClick={() => file.current?.click()} className="group relative" aria-label="Сменить обложку">
          <Cover src={cover} seed={track.id} className="h-24 w-24" />
          <span className="absolute inset-0 grid place-items-center rounded-2xl bg-black/50 opacity-0 transition group-hover:opacity-100 max-sm:opacity-100"><ImageIcon className="h-6 w-6" /></span>
        </button>
        <input ref={file} type="file" accept="image/*" hidden onChange={(e) => e.target.files?.[0] && uploadCover(e.target.files[0])} />
        <div className="text-sm text-fog">
          {track.format?.toUpperCase()} · {fmtBytes(track.size_bytes)} · {fmtTime(track.duration_ms)}<br />Нажмите на обложку, чтобы заменить
        </div>
      </div>
      <Field label="Название"><input className="input" value={f.title} maxLength={200} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
      <Field label="Исполнитель"><input className="input" value={f.artist} maxLength={200} onChange={(e) => setF({ ...f, artist: e.target.value })} /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Альбом"><input className="input" value={f.album} onChange={(e) => setF({ ...f, album: e.target.value })} /></Field>
        <Field label="Жанр"><input className="input" value={f.genre} onChange={(e) => setF({ ...f, genre: e.target.value })} /></Field>
      </div>
      <Field label="Вайб"><MoodPicker value={f.mood} onChange={(mood) => setF({ ...f, mood })} /></Field>
      <Field label="Доступ"><VisibilityPicker value={f.visibility} embed={track.kind === 'embed'} onChange={(visibility) => setF({ ...f, visibility })} /></Field>
      {track.kind === 'audio' && <Toggle checked={f.allow_save} onChange={(allow_save) => setF({ ...f, allow_save })} label="Разрешить добавлять в чужие библиотеки" hint="Другие смогут сохранить трек себе и добавить в плей-листы" />}
      <button disabled={busy || !f.title.trim() || !f.artist.trim()} onClick={save} className="btn-primary w-full h-12">{busy ? <Spinner className="h-5 w-5 text-white" /> : 'Сохранить'}</button>
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return <label className="block"><span className="label mb-2 block">{label}</span>{children}{hint && <span className="mt-1.5 block text-xs text-fog">{hint}</span>}</label>;
}

function PlaylistForm({ playlist, kind = 'playlist', onSaved, addTracks }: { playlist?: Playlist; kind?: 'playlist' | 'collection'; onSaved?: (p: Playlist) => void; addTracks?: string[] }) {
  const [f, setF] = useState({ title: playlist?.title ?? '', description: playlist?.description ?? '', visibility: playlist?.visibility ?? 'private' as Visibility, kind: playlist?.kind ?? kind, mood: playlist?.mood ?? null });
  const [busy, setBusy] = useState(false);
  const close = useUI((s) => s.close);
  const router = useRouter();
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    try {
      const p = playlist
        ? await api<Playlist>(`/api/playlists/${playlist.id}`, { method: 'PATCH', body: { ...f, description: f.description || null } })
        : await api<Playlist>('/api/playlists', { body: { ...f, description: f.description || null, track_ids: addTracks } });
      invalidate('/api/playlists'); invalidate('/api/home'); haptic('success');
      toast(playlist ? 'Плей-лист обновлён' : addTracks?.length ? `Создан «${p.title}» и трек добавлен` : 'Плей-лист создан');
      close(); onSaved?.(p);
      if (!playlist && !addTracks) router.push(`/playlist/${p.id}`);
    } catch (err) { toastError(err); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="space-y-4 pb-2">
      <Field label="Название"><input className="input" autoFocus required maxLength={100} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Например, «Ночная дорога»" /></Field>
      <Field label="Описание"><textarea className="input h-24 py-3 resize-none" maxLength={1000} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="О чём этот плей-лист?" /></Field>
      <Field label="Тип">
        <div className="flex gap-2">
          <button type="button" onClick={() => setF({ ...f, kind: 'playlist' })} className={clsx('chip', f.kind === 'playlist' && 'chip-active')}>Плей-лист</button>
          <button type="button" onClick={() => setF({ ...f, kind: 'collection' })} className={clsx('chip', f.kind === 'collection' && 'chip-active')}>Коллекция</button>
        </div>
      </Field>
      <Field label="Вайб"><MoodPicker value={f.mood} onChange={(mood) => setF({ ...f, mood })} /></Field>
      <Field label="Доступ"><VisibilityPicker value={f.visibility} onChange={(visibility) => setF({ ...f, visibility })} /></Field>
      <button disabled={busy || !f.title.trim()} className="btn-primary w-full h-12">{busy ? <Spinner className="h-5 w-5 text-white" /> : playlist ? 'Сохранить' : 'Создать'}</button>
    </form>
  );
}

function SleepTimer() {
  const sleepAt = usePlayer((s) => s.sleepAt);
  const end = usePlayer((s) => s.sleepEndOfTrack);
  const setSleep = usePlayer((s) => s.setSleep);
  const crossfade = usePlayer((s) => s.crossfade);
  const setCrossfade = usePlayer((s) => s.setCrossfade);
  const close = useUI((s) => s.close);
  const pick = (m: number | 'track' | null) => { setSleep(m); haptic('select'); toast(m === null ? 'Таймер сна выключен' : m === 'track' ? 'Остановлю в конце трека' : `Остановлю через ${m} мин`, 'info'); close(); };
  return (
    <div className="pb-2">
      {(sleepAt || end) && <div className="mb-3 flex items-center gap-2 rounded-2xl bg-ember/10 px-4 py-3 text-sm"><Moon className="h-4 w-4 text-ember" />{end ? 'Остановка в конце трека' : `Остановка в ${new Date(sleepAt!).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}`}</div>}
      <div className="grid grid-cols-3 gap-2">
        {[5, 15, 30, 45, 60, 90].map((m) => <button key={m} onClick={() => pick(m)} className="btn-ghost h-14 rounded-2xl">{m} мин</button>)}
      </div>
      <button onClick={() => pick('track')} className="btn-ghost mt-2 w-full h-12 rounded-2xl">В конце текущего трека</button>
      {(sleepAt || end) && <button onClick={() => pick(null)} className="mt-2 w-full py-3 text-sm font-semibold text-ember-300">Выключить таймер</button>}
      <div className="mt-6 border-t border-white/[0.06] pt-4">
        <div className="flex items-center justify-between"><span className="font-semibold">Кроссфейд</span><span className="text-sm tabular-nums text-fog">{crossfade ? `${crossfade} с` : 'выкл'}</span></div>
        {isIOS() ? <p className="mt-1 text-xs text-fog">На iPhone/iPad браузер не позволяет плавно менять громкость, поэтому переходы без кроссфейда.</p> : (
          <input type="range" className="slider mt-2 w-full" min={0} max={12} step={1} value={crossfade} style={{ ['--p' as any]: `${(crossfade / 12) * 100}%` }} onChange={(e) => setCrossfade(Number(e.target.value))} aria-label="Длительность кроссфейда" />
        )}
      </div>
    </div>
  );
}

function Report({ track }: { track: Track }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const close = useUI((s) => s.close);
  const reasons = ['Нарушение авторских прав', 'Оскорбительный контент', 'Спам', 'Другое'];
  const send = async () => {
    setBusy(true);
    try { await api(`/api/tracks/${track.id}/report`, { body: { reason } }); toast('Жалоба отправлена модераторам'); close(); } catch (e) { toastError(e); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-3 pb-2">
      <div className="flex flex-wrap gap-2">{reasons.map((r) => <button key={r} onClick={() => setReason(r)} className={clsx('chip', reason === r && 'chip-active')}>{r}</button>)}</div>
      <textarea className="input h-28 py-3 resize-none" placeholder="Опишите проблему" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} />
      <button disabled={busy || reason.trim().length < 3} onClick={send} className="btn-primary w-full">Отправить</button>
    </div>
  );
}

function LyricsEdit({ track, initial, onSaved }: { track: Track; initial: string; onSaved?: () => void }) {
  const [text, setText] = useState(initial);
  const [busy, setBusy] = useState(false);
  const close = useUI((s) => s.close);
  const pos = usePlayer((s) => s.queue[s.index]?.id === track.id ? s.position : null);
  const stamp = () => {
    if (pos == null) return;
    const m = Math.floor(pos / 60000), s = ((pos % 60000) / 1000).toFixed(2).padStart(5, '0');
    setText((t) => `${t}${t && !t.endsWith('\n') ? '\n' : ''}[${String(m).padStart(2, '0')}:${s}] `);
  };
  const save = async () => {
    setBusy(true);
    try {
      const r = await api<{ synced: unknown[] | null }>(`/api/tracks/${track.id}/lyrics`, { method: 'PUT', body: { text } });
      invalidate(`/api/tracks/${track.id}/lyrics`); toast(r.synced ? `Сохранено: ${r.synced.length} синхронизированных строк` : 'Текст сохранён');
      onSaved?.(); close();
    } catch (e) { toastError(e); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-3 pb-2">
      <p className="text-sm text-fog">Вставьте текст. Для синхронизации с музыкой используйте формат LRC: <code className="rounded bg-white/10 px-1.5 text-snow">[01:23.45] строка</code>. Добавляйте только тексты, на которые у вас есть права.</p>
      <textarea className="input h-[42dvh] py-3 font-mono text-sm leading-relaxed" value={text} onChange={(e) => setText(e.target.value)} maxLength={20000} placeholder={'[00:12.00] Первая строка\n[00:15.50] Вторая строка'} />
      <div className="flex gap-2">
        {pos != null && <button onClick={stamp} className="btn-ghost flex-1" title="Вставить текущее время трека">+ [{fmtTime(pos)}]</button>}
        <button disabled={busy} onClick={save} className="btn-primary flex-1">{busy ? <Spinner className="h-5 w-5 text-white" /> : 'Сохранить'}</button>
      </div>
    </div>
  );
}

