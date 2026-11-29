'use client';
import { use, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from '@/components/VLink';
import { Reorder, useDragControls } from 'framer-motion';
import { ArrowUpDown, Check, Copy, Globe, GripVertical, Image as ImageIcon, Lock, EyeOff, MoreHorizontal, Pencil, Share2, Trash2, Wand2, Disc3 } from 'lucide-react';
import { api, invalidate, useApi } from '@/lib/api';
import { useUI, toast, toastError } from '@/store/ui';
import { usePlayer } from '@/store/player';
import { Cover, Empty, ErrorBox, PageLoader } from '@/components/ui';
import { PlaylistCover } from '@/components/Cards';
import { PlayBar, TrackPanel } from '@/components/Collection';
import { Sheet, MenuItem } from '@/components/Sheet';
import { VIS_LABEL } from '@/lib/format';
import type { Playlist, Track } from '@/lib/types';

export default function PlaylistPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data: p, error, reload, set } = useApi<Playlist>(`/api/playlists/${id}`);
  const open = useUI((s) => s.open);
  const router = useRouter();
  const [menu, setMenu] = useState(false);
  const [reorder, setReorder] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  if (error && !p) return <ErrorBox error={error} retry={reload} />;
  if (!p) return <PageLoader />;
  const tracks = p.tracks ?? [];
  const ctx = { type: 'playlist' as const, id: p.id, title: p.title };
  const VisIcon = p.visibility === 'public' ? Globe : p.visibility === 'unlisted' ? EyeOff : Lock;

  const uploadCover = async (f: File) => {
    const fd = new FormData(); fd.append('file', f);
    try { set(await api<Playlist>(`/api/playlists/${id}/cover`, { form: fd })); invalidate('/api/playlists'); toast('Обложка обновлена'); } catch (e) { toastError(e); }
  };
  const act = async (fn: () => Promise<Playlist>, msg: string) => { try { set(await fn()); invalidate('/api/playlists'); toast(msg); } catch (e) { toastError(e); } setMenu(false); };

  return (
    <div>
      <header className="relative -mx-4 -mt-4 mb-6 overflow-hidden px-4 pb-6 pt-4 sm:-mx-6 sm:px-6 lg:-mx-10 lg:px-10">
        {p.cover_url && <img src={p.cover_url} alt="" className="pointer-events-none absolute inset-0 h-full w-full scale-125 object-cover opacity-30 blur-3xl" />}
        <div className="absolute inset-0 bg-gradient-to-b from-wine-700/40 to-ink" />
        <div className="relative flex flex-col items-center gap-6 sm:flex-row sm:items-end">
          <button disabled={!p.is_owner} onClick={() => file.current?.click()} className="group relative w-[58%] max-w-[240px] shrink-0 sm:w-[220px]" aria-label="Сменить обложку">
            <div className="absolute -inset-3 rounded-[30px] bg-ember/20 blur-2xl" />
            <PlaylistCover p={p} className="relative aspect-square w-full shadow-glow-lg" hero />
            {p.is_owner && <span className="absolute inset-0 grid place-items-center rounded-[22px] bg-black/50 opacity-0 transition group-hover:opacity-100"><ImageIcon className="h-8 w-8" /></span>}
          </button>
          <input ref={file} type="file" accept="image/*" hidden onChange={(e) => e.target.files?.[0] && uploadCover(e.target.files[0])} />
          <div className="min-w-0 flex-1 text-center sm:text-left">
            <div className="label flex items-center justify-center gap-1.5 sm:justify-start"><VisIcon className="h-3.5 w-3.5" />{p.kind === 'collection' ? 'Коллекция' : 'Плей-лист'} · {VIS_LABEL[p.visibility]}</div>
            <h1 className="mt-2 font-display text-3xl font-bold leading-tight sm:text-5xl">{p.title}</h1>
            {p.description && <p className="mt-2 max-w-2xl text-fog-300">{p.description}</p>}
            <p className="mt-2 text-sm text-fog">{p.is_owner ? 'Ваш плей-лист' : <Link href={`/u/${p.owner.id}`} className="hover:text-snow">{p.owner.name}</Link>}</p>
          </div>
        </div>
      </header>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <PlayBar tracks={tracks} ctx={ctx} />
        <div className="flex gap-2">
          <button onClick={() => open({ type: 'share', kind: 'playlist', title: p.title, links: p.share })} className="btn-icon glass" aria-label="Поделиться"><Share2 className="h-5 w-5" /></button>
          {p.is_owner && tracks.length > 1 && <button onClick={() => setReorder(!reorder)} className={`btn-icon glass ${reorder ? 'text-ember' : ''}`} aria-label="Изменить порядок">{reorder ? <Check className="h-5 w-5" /> : <ArrowUpDown className="h-5 w-5" />}</button>}
          <button onClick={() => setMenu(true)} className="btn-icon glass" aria-label="Ещё"><MoreHorizontal className="h-5 w-5" /></button>
        </div>
      </div>

      {!tracks.length ? (
        <Empty icon={<Disc3 className="h-7 w-7" />} title="Плей-лист пуст" text={p.is_owner ? 'Добавляйте треки через меню «…» → «Добавить в плей-лист» в библиотеке, поиске или плеере.' : 'Здесь пока нет доступных треков.'}
          action={p.is_owner && <Link href="/library" className="btn-primary">Открыть библиотеку</Link>} />
      ) : reorder ? (
        <ReorderList playlist={p} onSaved={set} />
      ) : (
        <TrackPanel tracks={tracks} ctx={ctx} showIndex onRemoved={reload} />
      )}

      <Sheet open={menu} onClose={() => setMenu(false)} title={p.title}>
        <div className="pb-2">
          {p.is_owner ? <>
            <MenuItem icon={<Pencil className="h-5 w-5" />} label="Изменить название, описание и доступ" onClick={() => { setMenu(false); open({ type: 'playlist-form', playlist: p, onSaved: (np) => set({ ...p, ...np }) }); }} />
            <MenuItem icon={<ImageIcon className="h-5 w-5" />} label="Загрузить обложку" onClick={() => { setMenu(false); file.current?.click(); }} />
            <MenuItem icon={<Wand2 className="h-5 w-5" />} label="Создать коллаж из обложек" hint="Автоматическая обложка из первых треков" onClick={() => act(async () => {
              if (p.has_custom_cover) await api(`/api/playlists/${id}/cover`, { method: 'DELETE' });
              return api<Playlist>(`/api/playlists/${id}/collage`, { method: 'POST' });
            }, 'Коллаж создан')} />
            <MenuItem danger icon={<Trash2 className="h-5 w-5" />} label="Удалить плей-лист" onClick={async () => {
              if (!confirm(`Удалить плей-лист «${p.title}»? Треки останутся в библиотеке.`)) return;
              try { await api(`/api/playlists/${id}`, { method: 'DELETE' }); invalidate('/api/playlists'); invalidate('/api/home'); toast('Плей-лист удалён'); router.push('/playlists'); } catch (e) { toastError(e); }
            }} />
          </> : (
            <MenuItem icon={<Copy className="h-5 w-5" />} label="Сохранить копию себе" hint="Будут добавлены треки, которые владельцы разрешили сохранять" onClick={async () => {
              try { const np = await api<Playlist>(`/api/playlists/${id}/copy`, { method: 'POST' }); invalidate('/api/playlists'); toast('Копия сохранена'); router.push(`/playlist/${np.id}`); } catch (e) { toastError(e); }
            }} />
          )}
          <MenuItem icon={<Share2 className="h-5 w-5" />} label="Поделиться" onClick={() => { setMenu(false); open({ type: 'share', kind: 'playlist', title: p.title, links: p.share }); }} />
        </div>
      </Sheet>
    </div>
  );
}

function ReorderList({ playlist, onSaved }: { playlist: Playlist; onSaved: (p: Playlist) => void }) {
  const [items, setItems] = useState<Track[]>(playlist.tracks ?? []);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const np = await api<Playlist>(`/api/playlists/${playlist.id}/order`, { method: 'PUT', body: { entry_ids: items.map((t) => t.entry_id) } });
      onSaved(np); toast('Порядок сохранён');
    } catch (e) { toastError(e); } finally { setBusy(false); }
  };
  const dirty = items.some((t, i) => t.entry_id !== playlist.tracks?.[i]?.entry_id);
  return (
    <div className="glass rounded-[28px] p-2 sm:p-3">
      <p className="px-2 pb-2 text-sm text-fog">Перетаскивайте треки за ручку. Порядок сохранится в базе.</p>
      <Reorder.Group axis="y" values={items} onReorder={setItems} className="space-y-1">
        {items.map((t) => <Item key={t.entry_id} t={t} />)}
      </Reorder.Group>
      <button disabled={!dirty || busy} onClick={save} className="btn-primary mt-3 w-full">Сохранить порядок</button>
    </div>
  );
}
function Item({ t }: { t: Track }) {
  const c = useDragControls();
  return (
    <Reorder.Item value={t} dragListener={false} dragControls={c} className="flex items-center gap-3 rounded-2xl bg-ink-700/70 p-2">
      <span onPointerDown={(e) => c.start(e)} className="grid h-10 w-8 cursor-grab touch-none place-items-center text-fog"><GripVertical className="h-5 w-5" /></span>
      <Cover src={t.cover_url} seed={t.id} className="h-11 w-11" rounded="rounded-xl" />
      <div className="min-w-0"><div className="truncate font-semibold">{t.title}</div><div className="truncate text-sm text-fog">{t.artist}</div></div>
    </Reorder.Item>
  );
}
