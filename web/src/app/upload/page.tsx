'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, Bookmark, Check, CloudUpload, Film, Image as ImageIcon, Info, Link as LinkIcon, Loader2, Music2, Play, Send, X } from 'lucide-react';
import { clsx } from 'clsx';
import { api, invalidate, uploadWithProgress, useApi } from '@/lib/api';
import { toast, toastError } from '@/store/ui';
import { usePlayer } from '@/store/player';
import { Cover, PageTitle, Segmented, Spinner, Toggle } from '@/components/ui';
import { Field, MoodPicker, VisibilityPicker } from '@/components/Sheets';
import { fmtBytes } from '@/lib/format';
import { haptic } from '@/lib/telegram';
import type { Playlist, Track, Visibility } from '@/lib/types';

const ACCEPT = 'audio/*,video/*,.mp3,.m4a,.aac,.wav,.flac,.ogg,.opus,.mp4,.mov,.webm,.mkv';

export default function UploadPage() {
  const [tab, setTab] = useState<'file' | 'soundcloud' | 'tiktok'>('file');
  const { data: cfg } = useApi<{ bot_username: string; max_upload_mb: number; uploads_enabled: boolean }>('/api/config');
  return (
    <div className="mx-auto max-w-3xl">
      <PageTitle title="Добавить музыку" subtitle="Аудио, ваше видео, ссылка SoundCloud или TikTok" />
      <div className="mb-5"><Segmented value={tab} onChange={setTab} options={[{ value: 'file', label: 'Файл или видео' }, { value: 'soundcloud', label: 'SoundCloud' }, { value: 'tiktok', label: 'TikTok' }]} /></div>
      {cfg && !cfg.uploads_enabled && <div className="mb-4 rounded-2xl bg-ember/10 p-4 text-sm text-ember-200">Загрузка временно отключена администратором.</div>}
      {tab === 'file' ? <FileUpload maxMb={cfg?.max_upload_mb ?? 100} /> : tab === 'soundcloud' ? <SoundCloud /> : <TikTok onUseFile={() => setTab('file')} />}
      {cfg && (
        <a href={`https://t.me/${cfg.bot_username}`} target="_blank" rel="noopener noreferrer" className="glass mt-6 flex items-center gap-4 rounded-3xl p-4 hover:bg-white/[0.07]">
          <span className="grid h-11 w-11 place-items-center rounded-2xl bg-ember/15 text-ember"><Send className="h-5 w-5" /></span>
          <span className="min-w-0 text-sm"><span className="block font-semibold">Или просто отправьте файл боту</span><span className="text-fog">Аудио, видео или ссылку — бот добавит в библиотеку и пришлёт уведомление</span></span>
        </a>
      )}
    </div>
  );
}

function FileUpload({ maxMb }: { maxMb: number }) {
  const [file, setFile] = useState<File | null>(null);
  const [cover, setCover] = useState<File | null>(null);
  const [coverPreview, setCoverPreview] = useState<string | null>(null);
  const [f, setF] = useState({ title: '', artist: '', album: '', mood: null as string | null, visibility: 'private' as Visibility, allow_save: true, playlist_id: '' });
  const [rights, setRights] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [result, setResult] = useState<Track | null>(null);
  const [drag, setDrag] = useState(false);
  const abortRef = useRef<() => void>(() => {});
  const input = useRef<HTMLInputElement>(null);
  const coverInput = useRef<HTMLInputElement>(null);
  const { data: playlists } = useApi<{ items: Playlist[] }>('/api/playlists');

  useEffect(() => { if (!cover) { setCoverPreview(null); return; } const u = URL.createObjectURL(cover); setCoverPreview(u); return () => URL.revokeObjectURL(u); }, [cover]);

  const pick = (fl: File | undefined) => {
    if (!fl) return;
    if (fl.size > maxMb * 1024 * 1024) { toast(`Файл больше ${maxMb} МБ`, 'error'); return; }
    if (!/^(audio|video)\//.test(fl.type) && !/\.(mp3|m4a|aac|wav|flac|ogg|opus|mp4|mov|webm|mkv|m4v|aiff?)$/i.test(fl.name)) { toast('Выберите аудио- или видеофайл', 'error'); return; }
    setFile(fl); setResult(null);
    const base = fl.name.replace(/\.[^.]+$/, '').replace(/_/g, ' ');
    const m = base.match(/^(.+?)\s+[-–—]\s+(.+)$/);
    setF((x) => ({ ...x, title: x.title || (m ? m[2] : base), artist: x.artist || (m ? m[1] : '') }));
  };

  const submit = async () => {
    if (!file || !rights) return;
    const fd = new FormData();
    fd.append('rights_confirmed', 'true');
    fd.append('title', f.title.trim()); fd.append('artist', f.artist.trim()); fd.append('album', f.album.trim());
    if (f.mood) fd.append('mood', f.mood);
    fd.append('visibility', f.visibility); fd.append('allow_save', String(f.allow_save));
    if (f.playlist_id) fd.append('playlist_id', f.playlist_id);
    if (cover) fd.append('cover', cover);
    fd.append('file', file);
    setProgress(0);
    const up = uploadWithProgress<Track>('/api/upload', fd, setProgress);
    abortRef.current = up.abort;
    try {
      const t = await up.promise;
      setResult(t); haptic('success'); invalidate('/api/library'); invalidate('/api/home');
    } catch (e) { toastError(e); } finally { setProgress(null); }
  };

  // poll processing status
  useEffect(() => {
    if (!result || result.status !== 'processing') return;
    const i = setInterval(async () => {
      try { const t = await api<Track>(`/api/tracks/${result.id}`); if (t.status !== 'processing') { setResult(t); invalidate('/api/'); if (t.status === 'ready') toast('Готово! Трек добавлен в библиотеку'); } } catch { /* keep polling */ }
    }, 1500);
    return () => clearInterval(i);
  }, [result]);

  const reset = () => { setFile(null); setCover(null); setResult(null); setRights(false); setF({ title: '', artist: '', album: '', mood: null, visibility: 'private', allow_save: true, playlist_id: '' }); };
  const isVideo = file && (file.type.startsWith('video/') || /\.(mp4|mov|webm|mkv|m4v)$/i.test(file.name));

  if (result) return <UploadResult t={result} onAnother={reset} />;

  return (
    <div className="space-y-5">
      <div onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={(e) => { e.preventDefault(); setDrag(false); pick(e.dataTransfer.files[0]); }}
        onClick={() => input.current?.click()} role="button" tabIndex={0}
        className={clsx('relative cursor-pointer overflow-hidden rounded-[28px] border-2 border-dashed p-8 text-center transition sm:p-12', drag ? 'border-ember bg-ember/10' : 'border-white/10 bg-white/[0.03] hover:border-ember/40 hover:bg-white/[0.05]')}>
        <input ref={input} type="file" accept={ACCEPT} hidden onChange={(e) => pick(e.target.files?.[0])} />
        {file ? (
          <div className="flex items-center justify-center gap-4 text-left">
            <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-ember/15 text-ember">{isVideo ? <Film className="h-6 w-6" /> : <Music2 className="h-6 w-6" />}</span>
            <div className="min-w-0"><div className="truncate font-semibold">{file.name}</div><div className="text-sm text-fog">{fmtBytes(file.size)} · {isVideo ? 'видео — извлечём звуковую дорожку' : 'аудио'}</div></div>
            <button onClick={(e) => { e.stopPropagation(); setFile(null); }} className="btn-icon" aria-label="Убрать файл"><X className="h-5 w-5" /></button>
          </div>
        ) : (
          <>
            <motion.div animate={{ y: [0, -6, 0] }} transition={{ repeat: Infinity, duration: 3 }} className="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-gradient-to-br from-ember to-wine-500 shadow-glow"><CloudUpload className="h-8 w-8" /></motion.div>
            <p className="mt-4 font-display text-lg font-semibold">Перетащите файл или нажмите</p>
            <p className="mt-1 text-sm text-fog">MP3, M4A, AAC, WAV, FLAC, OGG, OPUS · видео MP4, MOV, WEBM, MKV · до {maxMb} МБ</p>
          </>
        )}
      </div>

      <AnimatePresence>
        {file && (
          <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="glass space-y-4 rounded-[28px] p-5 sm:p-6">
            <div className="flex gap-4">
              <button type="button" onClick={() => coverInput.current?.click()} className="group relative shrink-0" aria-label="Обложка">
                <Cover src={coverPreview} seed={file.name} className="h-24 w-24 sm:h-28 sm:w-28" />
                <span className="absolute inset-0 grid place-items-center rounded-2xl bg-black/50 text-xs font-semibold opacity-0 transition group-hover:opacity-100 max-sm:opacity-100"><span className="flex flex-col items-center gap-1"><ImageIcon className="h-5 w-5" />{cover ? 'Заменить' : 'Обложка'}</span></span>
              </button>
              <input ref={coverInput} type="file" accept="image/*" hidden onChange={(e) => setCover(e.target.files?.[0] ?? null)} />
              <div className="min-w-0 flex-1 space-y-3">
                <input className="input" placeholder="Название" value={f.title} maxLength={200} onChange={(e) => setF({ ...f, title: e.target.value })} />
                <input className="input" placeholder="Исполнитель" value={f.artist} maxLength={200} onChange={(e) => setF({ ...f, artist: e.target.value })} />
              </div>
            </div>
            <p className="text-xs text-fog">Если оставить поля пустыми, возьмём название и исполнителя из тегов файла. Без обложки используем встроенную обложку {isVideo ? 'или кадр из видео' : 'из файла'}.</p>
            <Field label="Альбом"><input className="input" value={f.album} maxLength={200} onChange={(e) => setF({ ...f, album: e.target.value })} placeholder="Необязательно" /></Field>
            <Field label="Настроение"><MoodPicker value={f.mood} onChange={(mood) => setF({ ...f, mood })} /></Field>
            <Field label="Доступ"><VisibilityPicker value={f.visibility} onChange={(visibility) => setF({ ...f, visibility })} /></Field>
            {f.visibility !== 'private' && <Toggle checked={f.allow_save} onChange={(allow_save) => setF({ ...f, allow_save })} label="Разрешить сохранять другим" hint="Другие слушатели смогут добавить трек в свою библиотеку и плей-листы" />}
            {!!playlists?.items.length && (
              <Field label="Сразу добавить в плей-лист">
                <select className="input appearance-none" value={f.playlist_id} onChange={(e) => setF({ ...f, playlist_id: e.target.value })}>
                  <option value="">Не добавлять</option>
                  {playlists.items.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
                </select>
              </Field>
            )}
            <label className="flex cursor-pointer items-start gap-3 rounded-2xl bg-white/[0.04] p-4">
              <input type="checkbox" checked={rights} onChange={(e) => setRights(e.target.checked)} className="mt-0.5 h-5 w-5 accent-[#ff4d6d]" />
              <span className="text-sm"><span className="font-semibold">У меня есть права на этот файл</span><span className="block text-fog">Это моя запись, купленная музыка для личного использования или контент со свободной лицензией. Публикуя чужую музыку, вы можете нарушить авторские права.</span></span>
            </label>
            {progress !== null ? (
              <div>
                <div className="mb-2 flex justify-between text-sm"><span className="font-semibold">Загрузка…</span><span className="tabular-nums text-fog">{Math.round(progress * 100)}%</span></div>
                <div className="h-2 overflow-hidden rounded-full bg-white/10"><motion.div className="h-full rounded-full bg-gradient-to-r from-ember-600 to-ember-300 shadow-glow" animate={{ width: `${progress * 100}%` }} /></div>
                <button onClick={() => abortRef.current()} className="mt-3 text-sm font-semibold text-fog hover:text-snow">Отменить</button>
              </div>
            ) : (
              <button disabled={!rights} onClick={submit} className="btn-primary h-12 w-full text-base"><CloudUpload className="h-5 w-5" />Загрузить</button>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function UploadResult({ t, onAnother }: { t: Track; onAnother: () => void }) {
  return (
    <motion.div initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} className="glass rounded-[28px] p-6 text-center sm:p-8">
      <div className="relative mx-auto w-40">
        <Cover src={t.cover_url} seed={t.id} className="aspect-square w-full shadow-glow-lg" rounded="rounded-[26px]" />
        <span className={clsx('absolute -bottom-3 -right-3 grid h-12 w-12 place-items-center rounded-full border-4 border-ink', t.status === 'ready' ? 'bg-ember' : t.status === 'failed' ? 'bg-ember-700' : 'bg-ink-500')}>
          {t.status === 'ready' ? <Check className="h-6 w-6" /> : t.status === 'failed' ? <AlertTriangle className="h-5 w-5" /> : <Loader2 className="h-6 w-6 animate-spin" />}
        </span>
      </div>
      <h2 className="mt-6 font-display text-xl font-bold">{t.title}</h2>
      <p className="text-fog">{t.artist}</p>
      <p className="mt-4 text-sm">{t.status === 'processing' ? 'Обрабатываем: проверяем файл, извлекаем звук, строим волну…' : t.status === 'ready' ? 'Готово! Трек в вашей библиотеке.' : <span className="text-ember-200">{t.error}</span>}</p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        {t.status === 'ready' && <button onClick={() => usePlayer.getState().playTracks([t], 0, { type: 'track' })} className="btn-primary"><Play className="h-4 w-4 fill-white" />Слушать</button>}
        <Link href={`/track/${t.id}`} className="btn-ghost">Открыть</Link>
        <button onClick={onAnother} className="btn-ghost">Загрузить ещё</button>
      </div>
    </motion.div>
  );
}

interface Resolve { ok: boolean; meta: { title: string; author: string; thumbnail?: string; musicTitle?: string; embedUrl?: string } | null; explanation: string; can_embed: boolean; can_extract_audio: boolean }

function TikTok({ onUseFile }: { onUseFile: () => void }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Resolve | null>(null);
  const [saved, setSaved] = useState<Track | null>(null);
  const check = async () => {
    setBusy(true); setRes(null); setSaved(null);
    try { setRes(await api<Resolve>('/api/tiktok/resolve', { body: { url: url.trim() } })); } catch (e) { toastError(e); } finally { setBusy(false); }
  };
  const save = async () => {
    setBusy(true);
    try { const t = await api<Track>('/api/tiktok/save', { body: { url: url.trim() } }); setSaved(t); invalidate('/api/library'); toast('Ссылка сохранена в библиотеке'); } catch (e) { toastError(e); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-4">
      <div className="glass rounded-[28px] p-5 sm:p-6">
        <Field label="Ссылка на видео TikTok">
          <div className="flex gap-2">
            <div className="relative flex-1"><LinkIcon className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-fog-500" /><input className="input pl-11" inputMode="url" placeholder="https://www.tiktok.com/@…/video/…" value={url} onChange={(e) => setUrl(e.target.value)} /></div>
            <button disabled={busy || !/tiktok\.com\//i.test(url)} onClick={check} className="btn-primary h-12">{busy && !res ? <Spinner className="h-5 w-5 text-white" /> : 'Проверить'}</button>
          </div>
        </Field>
      </div>
      {res && (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="glass space-y-4 rounded-[28px] p-5 sm:p-6">
          {res.meta && (
            <div className="flex gap-4">
              <Cover src={res.meta.thumbnail} seed={url} className="h-24 w-[68px] shrink-0" rounded="rounded-xl" />
              <div className="min-w-0"><div className="line-clamp-2 font-semibold">{res.meta.title}</div><div className="text-sm text-fog">{res.meta.author}</div>{res.meta.musicTitle && <div className="mt-1 text-sm text-ember-300">♬ {res.meta.musicTitle}</div>}</div>
            </div>
          )}
          <div className="flex gap-3 rounded-2xl bg-white/[0.04] p-4 text-sm"><Info className="mt-0.5 h-5 w-5 shrink-0 text-ember" /><p className="text-fog-300">{res.explanation}</p></div>
          <div className="flex flex-wrap gap-3">
            {res.can_embed && !saved && <button disabled={busy} onClick={save} className="btn-primary"><Bookmark className="h-4 w-4" />Сохранить ссылку</button>}
            {saved && <button onClick={() => usePlayer.setState({ embed: saved })} className="btn-primary"><Play className="h-4 w-4 fill-white" />Открыть плеер</button>}
            <button onClick={onUseFile} className="btn-ghost"><Film className="h-4 w-4" />Загрузить своё видео</button>
          </div>
        </motion.div>
      )}
    </div>
  );
}

interface ScResolve { ok: boolean; meta: { title: string; artist: string; thumbnail?: string; isPlaylist: boolean } | null; explanation?: string }

function SoundCloud() {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<ScResolve | null>(null);
  const [saved, setSaved] = useState<Track | null>(null);
  const valid = /soundcloud\.com\/|snd\.sc\//i.test(url);
  const check = async () => {
    setBusy(true); setRes(null); setSaved(null);
    try { setRes(await api<ScResolve>('/api/soundcloud/resolve', { body: { url: url.trim() } })); } catch (e) { toastError(e); } finally { setBusy(false); }
  };
  const save = async (play: boolean) => {
    setBusy(true);
    try {
      const t = await api<Track>('/api/soundcloud/save', { body: { url: url.trim() } });
      setSaved(t); invalidate('/api/library'); invalidate('/api/home'); haptic('success');
      if (play) usePlayer.getState().playTracks([t], 0, { type: 'track', title: 'SoundCloud' }); else toast('Сохранено в библиотеку');
    } catch (e) { toastError(e); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-4">
      <div className="glass rounded-[28px] p-5 sm:p-6">
        <Field label="Ссылка на трек или плей-лист SoundCloud">
          <div className="flex gap-2">
            <div className="relative flex-1"><LinkIcon className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-fog-500" /><input className="input pl-11" inputMode="url" placeholder="https://soundcloud.com/артист/трек" value={url} onChange={(e) => setUrl(e.target.value)} /></div>
            <button disabled={busy || !valid} onClick={check} className="btn-primary h-12">{busy && !res ? <Spinner className="h-5 w-5 text-white" /> : 'Найти'}</button>
          </div>
        </Field>
        <p className="mt-3 text-xs text-fog">Трек будет играть прямо в приложении — через официальный плеер SoundCloud, которым управляют наши кнопки. Файл не скачивается: так музыка остаётся легальной, а автор получает прослушивания.</p>
      </div>
      {res && (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="glass space-y-4 rounded-[28px] p-5 sm:p-6">
          {res.meta ? (
            <>
              <div className="flex items-center gap-4">
                <Cover src={res.meta.thumbnail} seed={url} className="h-20 w-20" rounded="rounded-2xl" />
                <div className="min-w-0"><div className="line-clamp-2 font-semibold">{res.meta.title}</div><div className="text-sm text-fog">{res.meta.artist}{res.meta.isPlaylist ? ' · плей-лист' : ''}</div></div>
              </div>
              {saved ? (
                <div className="flex flex-wrap gap-3">
                  <button onClick={() => usePlayer.getState().playTracks([saved], 0, { type: 'track', title: 'SoundCloud' })} className="btn-primary"><Play className="h-4 w-4 fill-white" />Слушать</button>
                  <Link href={`/track/${saved.id}`} className="btn-ghost">Открыть</Link>
                </div>
              ) : (
                <div className="flex flex-wrap gap-3">
                  <button disabled={busy} onClick={() => save(true)} className="btn-primary"><Play className="h-4 w-4 fill-white" />Сохранить и слушать</button>
                  <button disabled={busy} onClick={() => save(false)} className="btn-ghost">Только сохранить</button>
                </div>
              )}
            </>
          ) : <div className="flex gap-3 text-sm"><AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-ember" /><p className="text-fog-300">{res.explanation}</p></div>}
        </motion.div>
      )}
    </div>
  );
}
