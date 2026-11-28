'use client';
import { useRef, useState } from 'react';
import Link from 'next/link';
import { Camera, LogOut, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/store/auth';
import { usePlayer } from '@/store/player';
import { toast, toastError } from '@/store/ui';
import { Cover, PageLoader, PageTitle, Toggle } from '@/components/ui';
import { AdminLink } from '@/components/AppShell';
import { inTelegram } from '@/lib/telegram';
import { isIOS } from '@/lib/engine';
import { fmtBytes } from '@/lib/format';
import type { Me } from '@/lib/types';

export default function SettingsPage() {
  const me = useAuth((s) => s.me);
  const setMe = useAuth((s) => s.setMe);
  const logout = useAuth((s) => s.logout);
  const crossfade = usePlayer((s) => s.crossfade);
  const radio = usePlayer((s) => s.radio);
  const [bio, setBio] = useState(me?.bio ?? '');
  const file = useRef<HTMLInputElement>(null);
  if (!me) return <PageLoader />;
  const patch = async (body: object, msg = 'Сохранено') => { try { setMe(await api<Me>('/api/me', { method: 'PATCH', body })); toast(msg); } catch (e) { toastError(e); } };
  const avatar = async (f: File) => { const fd = new FormData(); fd.append('file', f); try { setMe(await api<Me>('/api/me/avatar', { form: fd })); toast('Аватар обновлён'); } catch (e) { toastError(e); } };
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <PageTitle title="Настройки профиля" />
      <section className="glass rounded-[28px] p-5 sm:p-6">
        <div className="flex items-center gap-5">
          <button onClick={() => file.current?.click()} className="group relative" aria-label="Сменить аватар">
            <Cover src={me.avatar_url} seed={String(me.id)} className="h-20 w-20" rounded="rounded-full" />
            <span className="absolute inset-0 grid place-items-center rounded-full bg-black/50 opacity-0 group-hover:opacity-100 max-sm:opacity-100"><Camera className="h-5 w-5" /></span>
          </button>
          <input ref={file} type="file" accept="image/*" hidden onChange={(e) => e.target.files?.[0] && avatar(e.target.files[0])} />
          <div className="min-w-0"><div className="truncate font-display text-xl font-bold">{me.name}</div><div className="text-sm text-fog">{me.username ? `@${me.username} · ` : ''}Telegram ID {me.tg_id}</div>
            {me.avatar_url && <button onClick={async () => { setMe(await api<Me>('/api/me/avatar', { method: 'DELETE' })); }} className="mt-1 text-xs font-semibold text-fog hover:text-snow">Удалить аватар</button>}
          </div>
        </div>
        <label className="mt-5 block"><span className="label mb-2 block">О себе</span>
          <textarea className="input h-24 py-3 resize-none" maxLength={300} value={bio} onChange={(e) => setBio(e.target.value)} placeholder="Что вы любите слушать?" />
        </label>
        <button onClick={() => patch({ bio })} disabled={bio === (me.bio ?? '')} className="btn-primary mt-3">Сохранить</button>
      </section>

      <Link href="/appearance" className="glass flex items-center justify-between rounded-[28px] p-5 hover:bg-white/[0.07] sm:p-6">
        <span><span className="h-section block">Оформление</span><span className="text-sm text-fog">Анимированный фон, затемнение</span></span><span className="text-fog">→</span>
      </Link>

      <section className="glass divide-y divide-white/[0.06] rounded-[28px] px-5 sm:px-6">
        <h2 className="h-section py-4">Приватность</h2>
        <Toggle checked={me.privacy.profile_public} onChange={(v) => patch({ privacy: { profile_public: v } })} label="Публичный профиль" hint="Профиль виден по ссылке и в поиске" />
        <Toggle checked={me.privacy.show_activity} onChange={(v) => patch({ privacy: { show_activity: v } })} label="Показывать, что я слушаю" hint="Music Activity в вашем профиле" />
        <Toggle checked={me.privacy.show_favorites} onChange={(v) => patch({ privacy: { show_favorites: v } })} label="Показывать любимые треки" />
        <Toggle checked={me.privacy.links_public !== false} onChange={(v) => patch({ privacy: { links_public: v } }, v ? 'Ваши ссылки видны всем в каталоге' : 'Ваши ссылки теперь видны только вам')} label="Делиться присланными ссылками" hint="Треки SoundCloud и TikTok, которые вы присылаете, появляются в общем каталоге. Выключите, чтобы они были видны только вам" />
        <Toggle checked={me.privacy.show_history} onChange={(v) => patch({ privacy: { show_history: v } })} label="Показывать историю прослушивания" />
      </section>

      <section className="glass rounded-[28px] px-5 py-2 sm:px-6">
        <h2 className="h-section py-3">Плеер</h2>
        <Toggle checked={radio} onChange={(v) => usePlayer.getState().setRadio(v)} label="Автовоспроизведение" hint="Когда трек или плей-лист закончится, дальше сами играют похожие треки" />
        <div className="py-3">
          <div className="flex justify-between"><span className="font-semibold">Кроссфейд</span><span className="text-sm text-fog">{crossfade ? `${crossfade} с` : 'выкл'}</span></div>
          {isIOS() ? <p className="mt-1 text-xs text-fog">Недоступно на iPhone/iPad из-за ограничений Safari.</p> :
            <input type="range" className="slider mt-2 w-full" min={0} max={12} value={crossfade} style={{ ['--p' as any]: `${(crossfade / 12) * 100}%` }} onChange={(e) => usePlayer.getState().setCrossfade(Number(e.target.value))} aria-label="Кроссфейд" />}
        </div>
      </section>

      <section className="glass rounded-[28px] p-5 sm:p-6 text-sm">
        <h2 className="h-section mb-3">Хранилище</h2>
        <p className="text-fog">Вы загрузили <b className="text-snow">{me.counts.uploads}</b> треков, занято <b className="text-snow">{fmtBytes(me.storage_bytes)}</b>.</p>
        <div className="mt-4 flex flex-wrap gap-3">
          <Link href="/library?filter=uploaded" className="btn-ghost">Управлять треками</Link>
          <button className="btn-ghost" onClick={async () => { if (!confirm('Очистить историю прослушивания?')) return; await api('/api/history', { method: 'DELETE' }); toast('История очищена'); }}><Trash2 className="h-4 w-4" />Очистить историю</button>
        </div>
      </section>

      {!inTelegram() && <button onClick={logout} className="btn-ghost w-full text-ember-300"><LogOut className="h-4 w-4" />Выйти на этом устройстве</button>}
      <div className="text-center"><AdminLink /></div>
    </div>
  );
}
