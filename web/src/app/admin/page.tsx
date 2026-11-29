'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from '@/components/VLink';
import { clsx } from 'clsx';
import { Ban, BarChart3, Check, FileWarning, Flag, HardDrive, LogOut, Music2, RefreshCw, Server, Settings, Shield, Trash2, Users, X, ScrollText, Radio, Image as ImageIcon, Upload, Search, Eye, EyeOff } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { toast, toastError } from '@/store/ui';
import { Cover, Spinner, Toggle } from '@/components/ui';
import { fmtBytes, fmtTime, timeAgo } from '@/lib/format';

const adm = <T,>(path: string, opts: { method?: string; body?: unknown } = {}) => api<T>(path, { ...opts, admin: true });

/** Admin panel: separate authentication (username + password -> admin JWT, kept in sessionStorage only). */
export default function AdminPage() {
  const [authed, setAuthed] = useState<boolean | null>(null);
  useEffect(() => { setAuthed(!!sessionStorage.getItem('rb_admin')); }, []);
  if (authed === null) return null;
  if (!authed) return <AdminLogin onDone={() => setAuthed(true)} />;
  return <AdminApp onLogout={() => { sessionStorage.removeItem('rb_admin'); setAuthed(false); }} />;
}

function AdminLogin({ onDone }: { onDone: () => void }) {
  const [u, setU] = useState(''); const [p, setP] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { const r = await api<{ token: string }>('/api/admin/login', { body: { username: u, password: p }, admin: true }); sessionStorage.setItem('rb_admin', r.token); onDone(); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="grid min-h-dvh place-items-center p-5">
      <form onSubmit={submit} className="glass w-full max-w-sm space-y-4 rounded-[28px] p-7">
        <div className="flex items-center gap-3"><span className="grid h-11 w-11 place-items-center rounded-2xl bg-ember/15 text-ember"><Shield className="h-5 w-5" /></span><div><h1 className="font-display text-xl font-bold">Администрирование</h1><p className="text-xs text-fog">Отдельная авторизация</p></div></div>
        <input className="input" placeholder="Логин" autoComplete="username" value={u} onChange={(e) => setU(e.target.value)} />
        <input className="input" placeholder="Пароль" type="password" autoComplete="current-password" value={p} onChange={(e) => setP(e.target.value)} />
        {err && <p className="text-sm text-ember-300">{err}</p>}
        <button disabled={busy || !u || !p} className="btn-primary w-full h-12">{busy ? <Spinner className="h-5 w-5 text-white" /> : 'Войти'}</button>
        <Link href="/" className="block text-center text-sm text-fog hover:text-snow">← К музыке</Link>
      </form>
    </div>
  );
}

const TABS = [
  { id: 'overview', label: 'Обзор', icon: BarChart3 }, { id: 'users', label: 'Пользователи', icon: Users }, { id: 'tracks', label: 'Музыка', icon: Music2 },
  { id: 'catalog', label: 'Каталог', icon: Radio }, { id: 'backgrounds', label: 'Фоны', icon: ImageIcon },
  { id: 'reports', label: 'Жалобы', icon: Flag }, { id: 'errors', label: 'Ошибки', icon: FileWarning }, { id: 'settings', label: 'Настройки', icon: Settings }, { id: 'audit', label: 'Журнал', icon: ScrollText },
] as const;
type Tab = (typeof TABS)[number]['id'];

function AdminApp({ onLogout }: { onLogout: () => void }) {
  const [tab, setTab] = useState<Tab>('overview');
  return (
    <div className="mx-auto max-w-7xl px-4 pb-16 pt-[calc(var(--content-top)+16px)] sm:px-6">
      <header className="mb-6 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-xl bg-ember/15 text-ember"><Shield className="h-5 w-5" /></span><h1 className="font-display text-2xl font-bold">Админ-панель</h1></div>
        <div className="flex gap-2"><Link href="/" className="btn-ghost max-sm:hidden">К музыке</Link><button onClick={onLogout} className="btn-icon glass" aria-label="Выйти"><LogOut className="h-5 w-5" /></button></div>
      </header>
      <nav className="mb-6 flex gap-2 overflow-x-auto no-scrollbar">
        {TABS.map((t) => <button key={t.id} onClick={() => setTab(t.id)} className={clsx('chip', tab === t.id && 'chip-active')}><t.icon className="h-4 w-4" />{t.label}</button>)}
      </nav>
      {tab === 'overview' && <Overview onAuthFail={onLogout} />}
      {tab === 'users' && <UsersTab />}
      {tab === 'tracks' && <TracksTab />}
      {tab === 'catalog' && <CatalogTab />}
      {tab === 'backgrounds' && <BackgroundsTab />}
      {tab === 'reports' && <ReportsTab />}
      {tab === 'errors' && <ErrorsTab />}
      {tab === 'settings' && <SettingsTab />}
      {tab === 'audit' && <AuditTab />}
    </div>
  );
}

function useAdmin<T>(path: string) {
  const [data, setData] = useState<T | null>(null); const [error, setError] = useState<ApiError | null>(null);
  const load = useCallback(() => { adm<T>(path).then(setData).catch(setError); }, [path]);
  useEffect(() => { load(); }, [load]);
  return { data, error, reload: load };
}

function Overview({ onAuthFail }: { onAuthFail: () => void }) {
  const { data, error } = useAdmin<any>('/api/admin/overview');
  useEffect(() => { if (error?.status === 401) onAuthFail(); }, [error, onAuthFail]);
  if (!data) return <Spinner />;
  const c = data.counts;
  const max = Math.max(1, ...data.daily.map((d: any) => d.plays));
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[[Users, 'Пользователи', c.users, `${c.active_day} активны за сутки`], [Music2, 'Треки', c.tracks, `${c.public_tracks} публичных`],
          [HardDrive, 'Аудио в хранилище', fmtBytes(c.audio_bytes), data.storage ? `диск: ${fmtBytes(data.storage.bytes)} / ${data.storage.objects} файлов` : 'объектное хранилище'],
          [BarChart3, 'Прослушиваний за сутки', c.plays_day, `${c.playlists} плей-листов`],
          [Flag, 'Открытые жалобы', c.open_reports, ''], [Server, 'В очереди обработки', c.queued_jobs, `${c.processing} обрабатываются`],
          [FileWarning, 'Ошибки обработки (7 дн.)', c.failed_jobs, `${c.failed} треков с ошибкой`], [Ban, 'Заблокировано', c.banned, '']].map(([I, l, v, s]: any, i) => (
          <div key={i} className="glass rounded-[22px] p-4"><I className="h-5 w-5 text-ember" /><div className="mt-2 font-display text-2xl font-bold">{v}</div><div className="text-sm text-fog">{l}</div>{s && <div className="mt-1 text-xs text-fog-500">{s}</div>}</div>
        ))}
      </div>
      <div className="glass rounded-[24px] p-5">
        <h2 className="h-section mb-4">Активность за 14 дней</h2>
        <div className="flex h-40 items-end gap-1.5">
          {data.daily.map((d: any) => (
            <div key={d.day} className="flex flex-1 flex-col items-center gap-1" title={`${d.day}: ${d.plays} прослуш., ${d.uploads} загрузок, ${d.signups} регистраций`}>
              <div className="flex w-full flex-1 items-end"><div className="w-full rounded-t-md bg-gradient-to-t from-ember-700 to-ember-300" style={{ height: `${Math.max(2, (d.plays / max) * 100)}%` }} /></div>
              <span className="text-[10px] text-fog-500">{d.day}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="glass rounded-[24px] p-5">
        <h2 className="h-section mb-3">Больше всего места занимают</h2>
        {data.top_storage.map((u: any) => <div key={u.id} className="flex justify-between py-1.5 text-sm"><span>{u.name} <span className="text-fog-500">#{u.id}</span></span><span className="text-fog">{fmtBytes(u.bytes)}</span></div>)}
      </div>
    </div>
  );
}

function UsersTab() {
  const [q, setQ] = useState(''); const [banned, setBanned] = useState(false);
  const { data, reload } = useAdmin<{ items: any[] }>(`/api/admin/users?q=${encodeURIComponent(q)}${banned ? '&status=banned' : ''}`);
  const ban = async (u: any) => {
    const reason = prompt(`Причина блокировки ${u.name}:`, 'Нарушение правил'); if (reason === null) return;
    try { await adm(`/api/admin/users/${u.id}/ban`, { body: { reason } }); toast('Пользователь заблокирован'); reload(); } catch (e) { toastError(e); }
  };
  const unban = async (u: any) => { try { await adm(`/api/admin/users/${u.id}/unban`, { method: 'POST' }); toast('Разблокирован'); reload(); } catch (e) { toastError(e); } };
  return (
    <div className="space-y-4">
      <div className="flex gap-2"><input className="input" placeholder="Имя, @username или Telegram ID" value={q} onChange={(e) => setQ(e.target.value)} /><button onClick={() => setBanned(!banned)} className={clsx('chip h-12', banned && 'chip-active')}>Заблокированные</button></div>
      <div className="glass overflow-hidden rounded-[22px]">
        {data?.items.map((u) => (
          <div key={u.id} className="flex flex-wrap items-center gap-3 border-b border-white/[0.05] p-3 last:border-0">
            <Cover src={u.avatar_url} seed={String(u.id)} className="h-10 w-10" rounded="rounded-full" />
            <div className="min-w-[160px] flex-1"><div className="font-semibold">{u.name} {u.is_banned && <span className="ml-1 rounded bg-ember/20 px-1.5 text-xs text-ember-200">бан</span>}</div><div className="text-xs text-fog">{u.username ? `@${u.username} · ` : ''}tg {u.tg_id} · {timeAgo(u.last_seen_at)}</div></div>
            <div className="text-xs text-fog">{u.tracks} тр. · {u.playlists} пл. · {fmtBytes(u.storage_bytes)}</div>
            {u.is_banned ? <button onClick={() => unban(u)} className="btn-ghost h-9 text-sm"><Check className="h-4 w-4" />Разблокировать</button> : <button onClick={() => ban(u)} className="btn-ghost h-9 text-sm text-ember-300"><Ban className="h-4 w-4" />Заблокировать</button>}
          </div>
        ))}
        {data && !data.items.length && <p className="p-6 text-center text-fog">Никого не найдено</p>}
      </div>
    </div>
  );
}

function TracksTab() {
  const [q, setQ] = useState(''); const [status, setStatus] = useState('');
  const { data, reload } = useAdmin<{ items: any[] }>(`/api/admin/tracks?q=${encodeURIComponent(q)}${status ? `&status=${status}` : ''}`);
  const remove = async (t: any) => {
    const reason = prompt(`Удалить «${t.title}»? Причина (увидит владелец):`, 'Нарушение авторских прав'); if (reason === null) return;
    try { await adm(`/api/admin/tracks/${t.id}`, { method: 'DELETE', body: { reason } }); toast('Удалено'); reload(); } catch (e) { toastError(e); }
  };
  const hide = async (t: any) => { try { await adm(`/api/admin/tracks/${t.id}`, { method: 'PATCH', body: { visibility: 'private' } }); toast('Скрыто из публичного доступа'); reload(); } catch (e) { toastError(e); } };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2"><input className="input flex-1" placeholder="Название, исполнитель или ID" value={q} onChange={(e) => setQ(e.target.value)} />
        {['', 'ready', 'processing', 'failed', 'removed'].map((s) => <button key={s} onClick={() => setStatus(s)} className={clsx('chip h-12', status === s && 'chip-active')}>{s || 'все'}</button>)}</div>
      <div className="glass overflow-hidden rounded-[22px]">
        {data?.items.map((t) => (
          <div key={t.id} className="flex flex-wrap items-center gap-3 border-b border-white/[0.05] p-3 last:border-0">
            <Cover src={t.cover_url} seed={t.id} className="h-11 w-11" rounded="rounded-lg" />
            <div className="min-w-[180px] flex-1">
              <div className="font-semibold">{t.title} <span className="font-normal text-fog">— {t.artist}</span></div>
              <div className="text-xs text-fog">{t.id} · {t.owner.name} · {t.source} · {t.visibility} · {t.status}{t.format ? ` · ${t.format} ${fmtBytes(t.size_bytes)} ${fmtTime(t.duration_ms)}` : ''} · ▶ {t.play_count}{t.rights_confirmed ? ' · права подтверждены' : ''}</div>
              {t.error && <div className="text-xs text-ember-300">{t.error}</div>}
            </div>
            {t.open_reports > 0 && <span className="rounded-full bg-ember/20 px-2 py-1 text-xs font-bold text-ember-200">{t.open_reports} жалоб</span>}
            {t.stream_url && <audio controls preload="none" src={t.stream_url} className="h-9 max-w-[220px]" />}
            {t.status !== 'removed' && <>{t.visibility !== 'private' && <button onClick={() => hide(t)} className="btn-ghost h-9 text-sm">Скрыть</button>}<button onClick={() => remove(t)} className="btn-icon h-9 w-9 text-ember-300" aria-label="Удалить"><Trash2 className="h-4 w-4" /></button></>}
          </div>
        ))}
        {data && !data.items.length && <p className="p-6 text-center text-fog">Ничего не найдено</p>}
      </div>
    </div>
  );
}

function ReportsTab() {
  const [st, setSt] = useState('open');
  const { data, reload } = useAdmin<{ items: any[] }>(`/api/admin/reports?status=${st}`);
  const resolve = async (r: any, status: 'resolved' | 'rejected', removeTrack = false) => {
    try {
      if (removeTrack) await adm(`/api/admin/tracks/${r.target_id}`, { method: 'DELETE', body: { reason: r.reason.slice(0, 300) } });
      else await adm(`/api/admin/reports/${r.id}`, { body: { status } });
      toast('Готово'); reload();
    } catch (e) { toastError(e); }
  };
  return (
    <div className="space-y-4">
      <div className="flex gap-2">{['open', 'resolved', 'rejected'].map((s) => <button key={s} onClick={() => setSt(s)} className={clsx('chip', st === s && 'chip-active')}>{({ open: 'Открытые', resolved: 'Решённые', rejected: 'Отклонённые' } as any)[s]}</button>)}</div>
      {data?.items.map((r) => (
        <div key={r.id} className="glass rounded-[22px] p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><div className="font-semibold">{r.target_type === 'track' ? `«${r.track_title ?? r.target_id}» — ${r.track_artist ?? ''}` : `${r.target_type} ${r.target_id}`}</div>
              <div className="mt-1 text-sm text-fog-300">{r.reason}</div><div className="mt-1 text-xs text-fog-500">от {r.reporter_name ?? '—'} · {timeAgo(r.created_at)}{r.track_status ? ` · трек: ${r.track_status}` : ''}</div></div>
            {r.status === 'open' && <div className="flex gap-2">
              {r.target_type === 'track' && r.track_status !== 'removed' && <button onClick={() => resolve(r, 'resolved', true)} className="btn-primary h-9 text-sm"><Trash2 className="h-4 w-4" />Удалить трек</button>}
              <button onClick={() => resolve(r, 'resolved')} className="btn-ghost h-9 text-sm"><Check className="h-4 w-4" />Решено</button>
              <button onClick={() => resolve(r, 'rejected')} className="btn-ghost h-9 text-sm"><X className="h-4 w-4" />Отклонить</button>
            </div>}
          </div>
        </div>
      ))}
      {data && !data.items.length && <p className="glass rounded-[22px] p-6 text-center text-fog">Жалоб нет</p>}
    </div>
  );
}

function ErrorsTab() {
  const jobs = useAdmin<{ items: any[] }>('/api/admin/jobs?status=failed');
  const errs = useAdmin<{ items: any[] }>('/api/admin/errors');
  const retry = async (id: number) => { try { await adm(`/api/admin/jobs/${id}/retry`, { method: 'POST' }); toast('Задача перезапущена'); jobs.reload(); } catch (e) { toastError(e); } };
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <section><h2 className="h-section mb-3">Ошибки обработки файлов</h2>
        <div className="glass overflow-hidden rounded-[22px]">{jobs.data?.items.map((j) => (
          <div key={j.id} className="border-b border-white/[0.05] p-3 text-sm last:border-0">
            <div className="flex items-center justify-between gap-2"><span className="font-semibold">#{j.id} {j.type} {j.track_title ? `· ${j.track_title}` : ''}</span><button onClick={() => retry(j.id)} className="btn-ghost h-8 px-3 text-xs"><RefreshCw className="h-3.5 w-3.5" />Повторить</button></div>
            <div className="mt-1 break-words text-xs text-ember-300">{j.last_error}</div><div className="text-xs text-fog-500">попыток: {j.attempts} · {timeAgo(j.updated_at)}</div>
          </div>
        ))}{jobs.data && !jobs.data.items.length && <p className="p-6 text-center text-fog">Нет ошибок</p>}</div>
      </section>
      <section><h2 className="h-section mb-3">Журнал ошибок</h2>
        <div className="glass max-h-[70vh] overflow-y-auto rounded-[22px]">{errs.data?.items.map((e) => (
          <div key={e.id} className="border-b border-white/[0.05] p-3 text-xs last:border-0"><div className="flex justify-between"><b className="text-ember-200">{e.scope}</b><span className="text-fog-500">{timeAgo(e.created_at)}</span></div><div className="mt-1 break-words text-fog-300">{e.message}</div>{e.details && <pre className="mt-1 overflow-x-auto text-[10px] text-fog-500">{JSON.stringify(e.details)}</pre>}</div>
        ))}{errs.data && !errs.data.items.length && <p className="p-6 text-center text-fog">Пусто</p>}</div>
      </section>
    </div>
  );
}

function SettingsTab() {
  const { data, reload } = useAdmin<any>('/api/admin/settings');
  const [s, setS] = useState<any>(null);
  useEffect(() => { if (data) setS(data); }, [data]);
  if (!s) return <Spinner />;
  const save = async () => {
    try { await adm('/api/admin/settings', { method: 'PUT', body: { uploads_enabled: s.uploads_enabled, public_uploads_enabled: s.public_uploads_enabled, max_upload_mb: Number(s.max_upload_mb), user_quota_mb: Number(s.user_quota_mb), maintenance_message: s.maintenance_message ?? '', required_channel: s.required_channel ?? '', lyrics_external: s.lyrics_external !== false } }); toast('Настройки сохранены'); reload(); }
    catch (e) { toastError(e); }
  };
  return (
    <div className="glass max-w-xl space-y-2 rounded-[24px] p-5">
      <Toggle checked={!!s.uploads_enabled} onChange={(v) => setS({ ...s, uploads_enabled: v })} label="Загрузка музыки включена" />
      <Toggle checked={!!s.public_uploads_enabled} onChange={(v) => setS({ ...s, public_uploads_enabled: v })} label="Разрешить публичные треки" />
      <label className="block py-2"><span className="label mb-2 block">Максимальный размер файла, МБ</span><input type="number" className="input" value={s.max_upload_mb} onChange={(e) => setS({ ...s, max_upload_mb: e.target.value })} /></label>
      <label className="block py-2"><span className="label mb-2 block">Квота пользователя, МБ</span><input type="number" className="input" value={s.user_quota_mb} onChange={(e) => setS({ ...s, user_quota_mb: e.target.value })} /></label>
      <label className="flex items-center justify-between gap-4 py-2"><span><span className="block font-semibold">Тексты песен из LRCLIB</span><span className="block text-xs text-fog">Открытая база текстов. Если правообладатель попросит — отключите здесь или скройте текст одного трека ниже.</span></span><input type="checkbox" className="h-5 w-5 accent-ember" checked={s.lyrics_external !== false} onChange={(e) => setS({ ...s, lyrics_external: e.target.checked })} /></label>
      <LyricsHide />
      <label className="block py-2"><span className="label mb-2 block">Обязательная подписка на канал</span><input className="input" placeholder="@RubatoSy — оставьте пустым, чтобы отключить" value={s.required_channel ?? ''} onChange={(e) => setS({ ...s, required_channel: e.target.value })} /><span className="mt-1 block text-xs text-fog">Бот должен быть администратором этого канала — иначе Telegram не даёт проверить подписку (тогда пускаем всех).</span></label>
      <label className="block py-2"><span className="label mb-2 block">Сообщение о техработах</span><input className="input" value={s.maintenance_message ?? ''} onChange={(e) => setS({ ...s, maintenance_message: e.target.value })} /></label>
      <button onClick={save} className="btn-primary w-full">Сохранить</button>
    </div>
  );
}

function AuditTab() {
  const { data } = useAdmin<{ items: any[] }>('/api/admin/audit');
  return (
    <div className="glass overflow-hidden rounded-[22px]">{data?.items.map((a) => (
      <div key={a.id} className="flex flex-wrap justify-between gap-2 border-b border-white/[0.05] p-3 text-sm last:border-0"><span><b>{a.admin}</b> · {a.action} {a.target && <span className="text-fog">→ {a.target}</span>}</span><span className="text-xs text-fog-500">{new Date(a.created_at).toLocaleString('ru-RU')}</span></div>
    ))}</div>
  );
}

function CatalogTab() {
  const { data, reload } = useAdmin<any>('/api/admin/catalog');
  const [search, setSearch] = useState(''); const [tags, setTags] = useState(''); const [lang, setLang] = useState('');
  const [offset, setOffset] = useState(0);
  const [res, setRes] = useState<any[] | null>(null); const [busy, setBusy] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [autoGenres, setAutoGenres] = useState<Set<string>>(new Set(['pop', 'electronic', 'lounge', 'rock', 'hiphop', 'ambient']));
  const [per, setPer] = useState(15);
  useEffect(() => { if (!data?.stats?.queued && !data?.stats?.processing) return; const i = setInterval(reload, 4000); return () => clearInterval(i); }, [data, reload]);
  if (!data) return <Spinner />;
  const find = async (o?: { search?: string; tags?: string; lang?: string; more?: boolean }) => {
    const s = o?.search ?? search, tg = o?.tags ?? tags, lg = o?.lang ?? lang, off = o?.more ? offset + 50 : 0;
    setBusy(true);
    try {
      const r = await adm<{ items: any[] }>(`/api/admin/catalog/jamendo?search=${encodeURIComponent(s)}&tags=${encodeURIComponent(tg)}&lang=${lg}&offset=${off}`);
      setOffset(off);
      const fresh = r.items.filter((x) => !x.imported).map((x) => x.id);
      if (o?.more) { setRes((prev) => [...(prev ?? []), ...r.items.filter((x) => !(prev ?? []).some((p) => p.id === x.id))]); setSel((prev) => new Set([...prev, ...fresh])); }
      else { setRes(r.items); setSel(new Set(fresh)); }
      if (!r.items.length && !o?.more) toast('Ничего не найдено — попробуйте убрать теги или сменить язык');
    } catch (e) { toastError(e); } finally { setBusy(false); }
  };
  const preset = (p: { search?: string; tags?: string; lang?: string }) => { setSearch(p.search ?? ''); setTags(p.tags ?? ''); setLang(p.lang ?? ''); find({ search: p.search ?? '', tags: p.tags ?? '', lang: p.lang ?? '' }); };
  const importSel = async () => {
    const tracks = (res ?? []).filter((x) => sel.has(x.id)).map((x) => x.raw);
    try { const r = await adm<{ queued: number }>('/api/admin/catalog/jamendo/import', { body: { tracks } }); toast(`В очереди на импорт: ${r.queued}`); setRes(null); reload(); } catch (e) { toastError(e); }
  };
  const auto = async () => {
    setBusy(true);
    try { const r = await adm<{ queued: number }>('/api/admin/catalog/jamendo/auto', { body: { genres: [...autoGenres], per_genre: per } }); toast(`В очереди на импорт: ${r.queued}`); reload(); } catch (e) { toastError(e); } finally { setBusy(false); }
  };
  const st = data.stats;
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[['В каталоге', st.ready], ['Обрабатывается', st.processing + st.queued], ['Ошибки', st.failed], ['Объём', fmtBytes(st.bytes)]].map(([l, v]: any) => (
          <div key={l} className="glass rounded-[22px] p-4"><div className="font-display text-2xl font-bold">{v}</div><div className="text-sm text-fog">{l}</div></div>
        ))}
      </div>
      <section className="glass flex flex-wrap items-center justify-between gap-3 rounded-[24px] p-5">
        <div><h2 className="h-section">Подборки SoundCloud</h2><p className="text-sm text-fog">Настроения и «Топ SoundCloud» обновляются сами каждые 12 часов. Можно обновить сейчас.</p></div>
        <button className="btn-ghost" onClick={async () => { try { await adm('/api/admin/soundcloud/curate', { body: {} }); toast('Обновляю подборки — займёт пару минут'); } catch (e) { toastError(e); } }}>Обновить сейчас</button>
      </section>
      {!data.configured ? (
        <div className="glass rounded-[24px] p-5 text-sm">
          <h2 className="h-section mb-2">Подключите Jamendo</h2>
          <p className="text-fog-300">Jamendo — легальная библиотека из сотен тысяч треков независимых артистов под лицензиями Creative Commons.</p>
          <ol className="mt-3 list-decimal space-y-1 pl-5 text-fog-300">
            <li>Зарегистрируйтесь на <a className="text-ember underline" href="https://devportal.jamendo.com" target="_blank" rel="noopener noreferrer">devportal.jamendo.com</a> и создайте приложение — это бесплатно.</li>
            <li>Скопируйте <b>Client ID</b> и добавьте в <code className="rounded bg-white/10 px-1">.env</code>: <code className="rounded bg-white/10 px-1">JAMENDO_CLIENT_ID=…</code></li>
            <li>Перезапустите сервер: <code className="rounded bg-white/10 px-1">docker compose up -d</code></li>
          </ol>
          <p className="mt-3 text-fog">Свои файлы, на которые у вас есть права, можно добавить командой <code className="rounded bg-white/10 px-1">npm run catalog:import</code> (см. README).</p>
        </div>
      ) : (
        <>
          <section className="glass rounded-[24px] p-5">
            <h2 className="h-section mb-1">Быстрое наполнение</h2>
            <p className="mb-3 text-sm text-fog">Импортирует самые популярные треки выбранных жанров (только те, где автор разрешил скачивание).</p>
            <div className="flex flex-wrap gap-2">{data.genres_available.map((g: any) => (
              <button key={g.tag} onClick={() => setAutoGenres((s) => { const n = new Set(s); n.has(g.tag) ? n.delete(g.tag) : n.add(g.tag); return n; })} className={clsx('chip', autoGenres.has(g.tag) && 'chip-active')}>{g.title}</button>
            ))}</div>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-sm">По <input type="number" min={1} max={100} value={per} onChange={(e) => setPer(Number(e.target.value))} className="input h-10 w-20" /> треков на жанр</label>
              <button disabled={busy || !autoGenres.size} onClick={auto} className="btn-primary"><Upload className="h-4 w-4" />Импортировать ~{autoGenres.size * per}</button>
            </div>
          </section>
          <section className="glass rounded-[24px] p-5">
            <h2 className="h-section mb-3">Поиск в Jamendo</h2>
            <div className="flex flex-wrap gap-2">
              <input className="input flex-1" placeholder="Название или исполнитель" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && find()} />
              <input className="input w-48" placeholder="Теги: chill, piano" value={tags} onChange={(e) => setTags(e.target.value)} />
              <select className="input w-40" value={lang} onChange={(e) => setLang(e.target.value)} aria-label="Язык текста">
                <option value="">Любой язык</option><option value="ru">Русский</option><option value="uk">Украинский</option><option value="en">Английский</option>
                <option value="fr">Французский</option><option value="de">Немецкий</option><option value="es">Испанский</option><option value="it">Итальянский</option>
              </select>
              <button disabled={busy} onClick={() => find()} className="btn-primary h-12"><Search className="h-4 w-4" />Найти</button>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <span className="self-center text-xs text-fog">Быстро:</span>
              <button className="chip" disabled={busy} onClick={() => preset({ tags: 'hiphop rap', lang: 'ru' })}>🇷🇺 Русский рэп</button>
              <button className="chip" disabled={busy} onClick={() => preset({ lang: 'ru' })}>🇷🇺 Вся музыка на русском</button>
              <button className="chip" disabled={busy} onClick={() => preset({ tags: 'pop', lang: 'ru' })}>🇷🇺 Русский поп</button>
              <button className="chip" disabled={busy} onClick={() => preset({ tags: 'rock', lang: 'ru' })}>🇷🇺 Русский рок</button>
              <button className="chip" disabled={busy} onClick={() => preset({ tags: 'trap' })}>Трэп</button>
              <button className="chip" disabled={busy} onClick={() => preset({ tags: 'hiphop rap' })}>Хип-хоп (весь мир)</button>
            </div>
            {res && (
              <div className="mt-4">
                <div className="mb-2 flex items-center justify-between text-sm"><span className="text-fog">Найдено {res.length} · выбрано {sel.size}</span><button disabled={!sel.size} onClick={importSel} className="btn-primary h-10">Импортировать выбранные</button></div>
                <div className="max-h-[60vh] space-y-1 overflow-y-auto">{res.map((t) => (
                  <label key={t.id} className={clsx('flex items-center gap-3 rounded-2xl p-2', t.imported ? 'opacity-50' : 'hover:bg-white/[0.04]')}>
                    <input type="checkbox" disabled={t.imported} checked={sel.has(t.id)} onChange={() => setSel((s) => { const n = new Set(s); n.has(t.id) ? n.delete(t.id) : n.add(t.id); return n; })} className="h-5 w-5 accent-[#ff4d6d]" />
                    <Cover src={t.image} seed={t.id} className="h-11 w-11" rounded="rounded-lg" />
                    <div className="min-w-0 flex-1"><div className="truncate font-semibold">{t.title} <span className="font-normal text-fog">— {t.artist}</span></div><div className="truncate text-xs text-fog">{fmtTime(t.duration * 1000)} · {t.genres.join(', ')}{t.imported ? ' · уже в каталоге' : ''}</div></div>
                    <audio controls preload="none" src={t.preview} className="h-9 w-40 max-sm:hidden" />
                  </label>
                ))}</div>
                {res.length >= 20 && <button disabled={busy} onClick={() => find({ more: true })} className="btn-ghost mt-3 w-full">Показать ещё</button>}
              </div>
            )}
          </section>
        </>
      )}
      <section className="glass rounded-[24px] p-5">
        <h2 className="h-section mb-3">Последние добавленные</h2>
        {data.recent.length === 0 ? <p className="text-sm text-fog">Каталог пуст.</p> : data.recent.map((t: any) => (
          <div key={t.id} className="flex items-center gap-3 border-b border-white/[0.05] py-2 last:border-0">
            <Cover src={t.cover_url} seed={t.id} className="h-10 w-10" rounded="rounded-lg" />
            <div className="min-w-0 flex-1"><div className="truncate text-sm font-semibold">{t.title} <span className="font-normal text-fog">— {t.artist}</span></div><div className="truncate text-xs text-fog">{t.genre ?? '—'} · {t.mood ?? 'без настроения'} · {t.license_name}</div>{t.error && <div className="text-xs text-ember-300">{t.error}</div>}</div>
            <span className={clsx('rounded-full px-2 py-0.5 text-xs', t.status === 'ready' ? 'bg-white/10' : t.status === 'failed' ? 'bg-ember/20 text-ember-200' : 'bg-white/5 text-fog')}>{t.status}</span>
          </div>
        ))}
      </section>
    </div>
  );
}

function BackgroundsTab() {
  const { data, reload } = useAdmin<any[]>('/api/admin/backgrounds');
  const [busy, setBusy] = useState(false); const [title, setTitle] = useState('');
  const upload = async (f: File) => {
    const fd = new FormData(); fd.append('title', title || f.name.replace(/\.[^.]+$/, '')); fd.append('file', f);
    setBusy(true);
    try {
      const r = await fetch('/api/admin/backgrounds', { method: 'POST', body: fd, headers: { authorization: `Bearer ${sessionStorage.getItem('rb_admin') ?? ''}` } });
      const j = await r.json().catch(() => null);
      if (!r.ok) throw new Error(j?.message ?? `Ошибка ${r.status}`);
      toast('Фон добавлен — он уже доступен всем в «Оформлении»'); setTitle(''); reload();
    } catch (e) { toastError(e); } finally { setBusy(false); }
  };
  const patch = async (id: string, body: object) => { try { await adm(`/api/admin/backgrounds/${id}`, { method: 'PATCH', body }); reload(); } catch (e) { toastError(e); } };
  const del = async (id: string) => { if (!confirm('Удалить фон?')) return; try { await adm(`/api/admin/backgrounds/${id}`, { method: 'DELETE' }); reload(); } catch (e) { toastError(e); } };
  return (
    <div className="space-y-6">
      <section className="glass rounded-[24px] p-5">
        <h2 className="h-section mb-1">Добавить фон</h2>
        <p className="mb-4 text-sm text-fog">Видео (MP4, MOV, WEBM) и GIF автоматически станут лёгким MP4 без звука — до 30 секунд, до 1280 px, по кругу. Картинки (JPG, PNG, WebP) — с медленным плавным движением. До 80 МБ.</p>
        <div className="flex flex-wrap gap-2">
          <input className="input flex-1" placeholder="Название (например, «Неоновый город»)" value={title} onChange={(e) => setTitle(e.target.value)} />
          <label className={clsx('btn-primary h-12 cursor-pointer', busy && 'pointer-events-none opacity-60')}>
            {busy ? <><Spinner className="h-4 w-4 text-white" />Обработка…</> : <><Upload className="h-4 w-4" />Выбрать файл</>}
            <input type="file" accept="video/*,image/*,.gif" hidden onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
          </label>
        </div>
      </section>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {data?.map((b) => (
          <div key={b.id} className={clsx('glass overflow-hidden rounded-[22px]', !b.enabled && 'opacity-50')}>
            <div className="relative aspect-[4/3] bg-black">
              {b.kind === 'video' ? <video src={b.url} poster={b.poster} muted loop playsInline autoPlay className="h-full w-full object-cover" /> : <img src={b.url} alt="" className="h-full w-full object-cover" />}
            </div>
            <div className="p-3">
              <div className="truncate text-sm font-semibold">{b.title}</div>
              <div className="text-xs text-fog">{b.kind === 'video' ? 'видео' : 'картинка'} · {fmtBytes(b.size_bytes)}</div>
              <div className="mt-2 flex gap-1">
                <button onClick={() => patch(b.id, { enabled: !b.enabled })} className="btn-icon h-9 w-9" aria-label={b.enabled ? 'Скрыть' : 'Показать'}>{b.enabled ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}</button>
                <button onClick={() => { const t = prompt('Название', b.title); if (t) patch(b.id, { title: t }); }} className="btn-ghost h-9 px-3 text-xs">Переименовать</button>
                <button onClick={() => del(b.id)} className="btn-icon h-9 w-9 text-ember-300" aria-label="Удалить"><Trash2 className="h-4 w-4" /></button>
              </div>
            </div>
          </div>
        ))}
      </div>
      {data && !data.length && <p className="text-sm text-fog">Пока нет своих фонов. Встроенные 9 анимированных фонов доступны всегда.</p>}
    </div>
  );
}

function LyricsHide() {
  const [id, setId] = useState('');
  const run = async (hidden: boolean) => {
    const tid = id.trim().split('/').pop() ?? '';
    if (!tid) return;
    try { await adm(`/api/admin/tracks/${encodeURIComponent(tid)}/lyrics-hidden`, { method: 'PUT', body: { hidden } }); toast(hidden ? 'Текст скрыт' : 'Текст снова показывается'); setId(''); } catch (e) { toastError(e); }
  };
  return (
    <div className="py-2"><span className="label mb-2 block">Скрыть текст у трека</span>
      <div className="flex gap-2"><input className="input" placeholder="ID трека или ссылка /track/…" value={id} onChange={(e) => setId(e.target.value)} />
        <button type="button" onClick={() => run(true)} className="btn-ghost h-12">Скрыть</button><button type="button" onClick={() => run(false)} className="btn-ghost h-12">Вернуть</button></div></div>
  );
}
