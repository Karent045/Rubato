import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Clock, Disc3, Heart, Home as HomeIcon, Library, ListMusic, LogOut, Play, Search, Send, Shuffle, Sparkles, Waves } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Avatar, Button, Card, ErrorBox, Spinner, cn, inputCls } from "../components/ui";
import { openExternal } from "../lib/api";
import { errText, useToast } from "../lib/toast";
import { music, onRubatoAuthError, useMusicStatus, useRb } from "./api";
import { startWave, usePlayer, type PlayContext } from "./player";
import type { Home, Mood, Playlist, Track } from "./types";
import { Cover, Shelf, TrackList, fmtMs } from "./ui";

type Section =
  | { kind: "home" }
  | { kind: "library" }
  | { kind: "favorites" }
  | { kind: "history" }
  | { kind: "playlists" }
  | { kind: "playlist"; id: string }
  | { kind: "catalog"; genre?: string }
  | { kind: "mood"; id: string }
  | { kind: "search"; q: string };

// ---------- вход ----------

function Connect({ serverUrl, error }: { serverUrl: string; error?: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [req, setReq] = useState<{ code: string; check: string; bot_url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const stop = useRef(false);
  useEffect(() => () => void (stop.current = true), []);

  const start = async () => {
    setBusy(true);
    stop.current = false;
    try {
      const r = await music.login();
      setReq(r);
      await openExternal(r.bot_url);
      const until = Date.now() + r.expires_in * 1000;
      while (!stop.current && Date.now() < until) {
        await new Promise((res) => setTimeout(res, 2000));
        const p = await music.poll(r.code).catch((e) => {
          throw e;
        });
        if (p.status === "done") {
          toast({ kind: "success", title: "Rubato подключён", text: "Музыка из вашей библиотеки теперь здесь." });
          await qc.invalidateQueries({ queryKey: ["music"] });
          return;
        }
      }
      if (!stop.current) toast({ kind: "error", title: "Время на подтверждение вышло", text: "Нажмите «Войти» ещё раз." });
    } catch (e) {
      toast({ kind: "error", title: "Не удалось войти в Rubato", text: errText(e) });
    } finally {
      setBusy(false);
      setReq(null);
    }
  };

  return (
    <div className="flex h-full items-center justify-center">
      <Card className="w-full max-w-lg space-y-5 p-8 text-center">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-accent to-fuchsia-500 shadow-lg shadow-accent/30">
          <Disc3 className="h-9 w-9 text-white" />
        </div>
        <div>
          <h1 className="text-2xl font-semibold">Музыка из Rubato</h1>
          <p className="mt-1 text-muted">Ваша библиотека, плей-листы, «Моя волна» и избранное — тот же аккаунт, что в Telegram.</p>
        </div>
        {req ? (
          <div className="space-y-3 rounded-2xl bg-bg p-5">
            <p className="text-sm text-muted">В Telegram открылся бот. Нажмите в нём «Подтвердить» — код должен совпасть:</p>
            <div className="font-mono text-4xl font-bold tracking-[0.3em] text-accent-2">{req.check}</div>
            <div className="flex items-center justify-center gap-2 text-sm text-muted">
              <Spinner className="h-4 w-4" /> Ждём подтверждения…
            </div>
            <div className="flex justify-center gap-2">
              <Button variant="ghost" onClick={() => openExternal(req.bot_url)}>
                <Send className="h-4 w-4" /> Открыть бота ещё раз
              </Button>
              <Button variant="ghost" onClick={() => (stop.current = true)}>
                Отмена
              </Button>
            </div>
          </div>
        ) : (
          <Button variant="primary" className="w-full py-3" onClick={start} loading={busy}>
            <Send className="h-4 w-4" /> Войти через Telegram
          </Button>
        )}
        {error && <ErrorBox error={error} />}
        <p className="text-xs text-muted">
          Сервер: {serverUrl} · меняется в Настройках. Бесплатный сервер может «просыпаться» до минуты.
        </p>
      </Card>
    </div>
  );
}

// ---------- разделы ----------

function Header({ title, sub, cover, tracks, ctx, onBack }: { title: string; sub?: ReactNode; cover?: string | null; tracks?: Track[]; ctx: PlayContext; onBack?: () => void }) {
  const total = tracks?.reduce((a, t) => a + (t.duration_ms || 0), 0) ?? 0;
  return (
    <div className="flex items-end gap-5">
      {onBack && (
        <button onClick={onBack} className="mb-1 self-start rounded-lg p-2 text-muted hover:bg-panel-2 hover:text-white" title="Назад">
          <ArrowLeft className="h-5 w-5" />
        </button>
      )}
      {cover !== undefined && <Cover url={cover} size={120} rounded="rounded-2xl" className="shadow-2xl" />}
      <div className="min-w-0 flex-1 space-y-1">
        <h1 className="truncate text-3xl font-bold">{title}</h1>
        <div className="text-sm text-muted">
          {sub}
          {tracks && (
            <>
              {sub ? " · " : ""}
              {tracks.length} треков · {Math.round(total / 60000)} мин
            </>
          )}
        </div>
      </div>
      {tracks && tracks.length > 0 && (
        <div className="flex gap-2">
          <Button variant="primary" onClick={() => usePlayer.getState().playTracks(tracks, 0, ctx)}>
            <Play className="h-4 w-4 fill-current" /> Слушать
          </Button>
          <Button
            onClick={() => {
              const p = usePlayer.getState();
              if (!p.shuffle) p.toggleShuffle();
              p.playTracks(tracks, Math.floor(Math.random() * tracks.length), ctx);
            }}
            title="Перемешать"
          >
            <Shuffle className="h-4 w-4" />
          </Button>
        </div>
      )}
    </div>
  );
}

function Loading({ q }: { q: { isLoading: boolean; error: unknown } }) {
  if (q.isLoading) return <Spinner className="mx-auto mt-16 h-7 w-7" />;
  if (q.error) return <ErrorBox error={q.error} />;
  return null;
}

function HomeView({ go }: { go: (s: Section) => void }) {
  const q = useRb<Home>("/api/home");
  const toast = useToast();
  if (!q.data) return <Loading q={q} />;
  const h = q.data;
  const cont = h.continue;
  return (
    <div className="space-y-8">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <button
          onClick={() => startWave().catch((e) => toast({ kind: "error", title: "Волна не запустилась", text: errText(e) }))}
          className="group relative overflow-hidden rounded-3xl bg-gradient-to-br from-accent via-fuchsia-600 to-orange-400 p-6 text-left shadow-xl shadow-accent/20"
        >
          <Waves className="absolute -right-6 -top-6 h-40 w-40 text-white/15 transition group-hover:scale-110" />
          <div className="text-sm font-medium text-white/80">Бесконечный поток под ваш вкус</div>
          <div className="mt-1 text-3xl font-bold">Моя волна</div>
          <div className="mt-6 inline-flex items-center gap-2 rounded-full bg-white px-4 py-2 text-sm font-semibold text-black">
            <Play className="h-4 w-4 fill-current" /> Запустить
          </div>
        </button>
        {cont ? (
          <button
            onClick={() => usePlayer.getState().playTracks([cont.track], 0, { type: "home", title: "Продолжить" }, cont.position_ms)}
            className="flex items-center gap-5 rounded-3xl border border-line bg-panel p-5 text-left transition hover:border-accent/50"
          >
            <Cover url={cont.track.cover_url} size={110} rounded="rounded-2xl" />
            <div className="min-w-0">
              <div className="text-sm text-muted">Продолжить с {fmtMs(cont.position_ms)}</div>
              <div className="truncate text-xl font-semibold">{cont.track.title}</div>
              <div className="truncate text-muted">{cont.track.artist}</div>
            </div>
          </button>
        ) : (
          <div className="flex items-center rounded-3xl border border-line bg-panel p-6 text-muted">
            Привет, {h.user.name}! Здесь появится трек, который вы не дослушали.
          </div>
        )}
      </div>

      {h.moods?.length > 0 && (
        <section className="space-y-3">
          <h3 className="text-lg font-semibold">Настроение</h3>
          <div className="flex flex-wrap gap-2">
            {h.moods.map((m) => (
              <button
                key={m.id}
                onClick={() => go({ kind: "mood", id: m.id })}
                className="rounded-2xl px-4 py-2.5 text-sm font-medium text-white shadow transition hover:scale-[1.03]"
                style={{ background: `linear-gradient(135deg, ${m.colors[0]}, ${m.colors[1]})` }}
              >
                {m.emoji} {m.title}
              </button>
            ))}
          </div>
        </section>
      )}

      <Shelf title="Рекомендации для вас" tracks={h.recommendations} ctx={{ type: "home", title: "Рекомендации" }} />
      <Shelf title="Недавно слушали" tracks={h.recent} ctx={{ type: "home", title: "Недавно слушали" }} />
      <Shelf title="Вы добавили" tracks={h.recently_added} ctx={{ type: "home", title: "Вы добавили" }} />
      <Shelf title="Популярное" tracks={h.popular} ctx={{ type: "home", title: "Популярное" }} />
      <Shelf title="Свежее" tracks={h.fresh} ctx={{ type: "home", title: "Свежее" }} />
      <Shelf title="Каталог" tracks={h.catalog} ctx={{ type: "catalog", title: "Каталог" }} />

      {h.playlists?.length > 0 && (
        <section className="space-y-3">
          <h3 className="text-lg font-semibold">Плей-листы</h3>
          <PlaylistGrid items={h.playlists} go={go} />
        </section>
      )}
    </div>
  );
}

function PlaylistGrid({ items, go }: { items: Playlist[]; go: (s: Section) => void }) {
  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6">
      {items.map((p) => (
        <button key={p.id} onClick={() => go({ kind: "playlist", id: p.id })} className="group space-y-2 text-left">
          <Cover url={p.cover_url ?? p.mini_covers?.[0] ?? null} size={160} rounded="rounded-2xl" className="!h-auto !w-full aspect-square ring-1 ring-line transition group-hover:ring-accent" />
          <div className="truncate text-sm font-medium">{p.title}</div>
          <div className="truncate text-xs text-muted">{p.track_count} треков</div>
        </button>
      ))}
    </div>
  );
}

function ListView({ path, title, ctx, empty, icon }: { path: string; title: string; ctx: PlayContext; empty: string; icon: ReactNode }) {
  const q = useRb<{ items: Track[] }>(path);
  return (
    <div className="space-y-6">
      <Header title={title} cover={undefined} tracks={q.data?.items} ctx={ctx} sub={<span className="inline-flex items-center gap-1">{icon}</span>} />
      <Loading q={q} />
      {q.data && <TrackList tracks={q.data.items} ctx={ctx} empty={empty} />}
    </div>
  );
}

function PlaylistsView({ go }: { go: (s: Section) => void }) {
  const q = useRb<{ items: Playlist[] }>("/api/playlists");
  return (
    <div className="space-y-6">
      <h1 className="text-3xl font-bold">Плей-листы</h1>
      <Loading q={q} />
      {q.data && (q.data.items.length ? <PlaylistGrid items={q.data.items} go={go} /> : <p className="text-muted">Плей-листов пока нет — создайте их в Rubato.</p>)}
    </div>
  );
}

function PlaylistView({ id, back }: { id: string; back: () => void }) {
  const q = useRb<Playlist>(`/api/playlists/${id}`);
  const p = q.data;
  const ctx: PlayContext = { type: "playlist", id, title: p?.title };
  return (
    <div className="space-y-6">
      {p ? <Header title={p.title} sub={p.description ?? p.owner.name ?? undefined} cover={p.cover_url ?? p.mini_covers?.[0] ?? null} tracks={p.tracks} ctx={ctx} onBack={back} /> : <Loading q={q} />}
      {p?.tracks && <TrackList tracks={p.tracks} ctx={ctx} empty="Плей-лист пуст" />}
    </div>
  );
}

function MoodView({ id, back }: { id: string; back: () => void }) {
  const q = useRb<{ mood: Mood; tracks: Track[] }>(`/api/moods/${id}`);
  const toast = useToast();
  const m = q.data?.mood;
  const ctx: PlayContext = { type: "mood", id, title: m?.title };
  return (
    <div className="space-y-6">
      {m ? (
        <div className="rounded-3xl p-6" style={{ background: `linear-gradient(135deg, ${m.colors[0]}, ${m.colors[1]})` }}>
          <button onClick={back} className="mb-3 rounded-lg p-1 text-white/80 hover:text-white">
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div className="text-4xl font-bold">
            {m.emoji} {m.title}
          </div>
          <div className="mt-1 text-white/80">{m.subtitle}</div>
          <div className="mt-4 flex gap-2">
            <Button className="bg-white text-black hover:bg-white/90" onClick={() => q.data && usePlayer.getState().playTracks(q.data.tracks, 0, ctx)}>
              <Play className="h-4 w-4 fill-current" /> Слушать
            </Button>
            <Button className="bg-black/30 text-white hover:bg-black/40" onClick={() => startWave(id).catch((e) => toast({ kind: "error", title: "Ошибка", text: errText(e) }))}>
              <Waves className="h-4 w-4" /> Волна с этим настроением
            </Button>
          </div>
        </div>
      ) : (
        <Loading q={q} />
      )}
      {q.data && <TrackList tracks={q.data.tracks} ctx={ctx} empty="Пока нет треков с этим настроением" />}
    </div>
  );
}

function CatalogView({ genre, go }: { genre?: string; go: (s: Section) => void }) {
  const genres = useRb<{ id: string; title: string; count: number }[]>("/api/catalog/genres");
  const q = useRb<{ items: Track[] }>(`/api/catalog?limit=100${genre ? `&genre=${encodeURIComponent(genre)}` : ""}`);
  const ctx: PlayContext = { type: "catalog", id: genre, title: "Каталог" };
  return (
    <div className="space-y-6">
      <Header title="Каталог" sub="Легальная музыка (Creative Commons и лицензированная)" tracks={q.data?.items} ctx={ctx} />
      <div className="flex flex-wrap gap-2">
        <button onClick={() => go({ kind: "catalog" })} className={cn("rounded-xl px-3 py-1.5 text-sm", !genre ? "bg-accent text-white" : "bg-panel-2 text-muted hover:text-white")}>
          Все
        </button>
        {genres.data?.map((g) => (
          <button
            key={g.id}
            onClick={() => go({ kind: "catalog", genre: g.id })}
            className={cn("rounded-xl px-3 py-1.5 text-sm", genre === g.id ? "bg-accent text-white" : "bg-panel-2 text-muted hover:text-white")}
          >
            {g.title} <span className="opacity-60">{g.count}</span>
          </button>
        ))}
      </div>
      <Loading q={q} />
      {q.data && <TrackList tracks={q.data.items} ctx={ctx} empty="Каталог пуст" />}
    </div>
  );
}

function SearchView({ q: query, go }: { q: string; go: (s: Section) => void }) {
  const q = useRb<{ tracks: Track[]; artists: { name: string; tracks: number; cover_url: string | null }[]; playlists: Playlist[] }>(
    query.trim().length >= 2 ? `/api/search?q=${encodeURIComponent(query.trim())}` : null,
  );
  if (query.trim().length < 2) return <p className="text-muted">Введите хотя бы 2 символа.</p>;
  const ctx: PlayContext = { type: "search", title: `Поиск: ${query}` };
  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-bold">«{query}»</h1>
      <Loading q={q} />
      {q.data && (
        <>
          {q.data.artists.length > 0 && (
            <div className="flex gap-4 overflow-x-auto pb-1">
              {q.data.artists.map((a) => (
                <button key={a.name} onClick={() => go({ kind: "search", q: a.name })} className="w-28 shrink-0 space-y-2 text-center">
                  <Cover url={a.cover_url} size={112} rounded="rounded-full" />
                  <div className="truncate text-sm font-medium">{a.name}</div>
                  <div className="text-xs text-muted">{a.tracks} треков</div>
                </button>
              ))}
            </div>
          )}
          <TrackList tracks={q.data.tracks} ctx={ctx} empty="Треков не найдено" />
          {q.data.playlists.length > 0 && (
            <section className="space-y-3">
              <h3 className="text-lg font-semibold">Плей-листы</h3>
              <PlaylistGrid items={q.data.playlists} go={go} />
            </section>
          )}
        </>
      )}
    </div>
  );
}

// ---------- страница ----------

const NAV: [Section["kind"], string, ReactNode][] = [
  ["home", "Главная", <HomeIcon className="h-4 w-4" />],
  ["library", "Библиотека", <Library className="h-4 w-4" />],
  ["favorites", "Избранное", <Heart className="h-4 w-4" />],
  ["playlists", "Плей-листы", <ListMusic className="h-4 w-4" />],
  ["catalog", "Каталог", <Sparkles className="h-4 w-4" />],
  ["history", "История", <Clock className="h-4 w-4" />],
];

export function MusicPage() {
  const status = useMusicStatus();
  const qc = useQueryClient();
  const [sec, setSec] = useState<Section>({ kind: "home" });
  const [, setStack] = useState<Section[]>([]);
  const [query, setQuery] = useState("");
  const toast = useToast();

  useEffect(() => {
    const off = onRubatoAuthError(() => {
      qc.invalidateQueries({ queryKey: ["music", "status"] });
    });
    return () => {
      off();
    };
  }, [qc]);

  const go = (s: Section) => {
    setStack((st) => [...st, sec]);
    setSec(s);
  };
  const back = () => {
    setStack((st) => {
      const prev = st[st.length - 1];
      setSec(prev ?? { kind: "home" });
      return st.slice(0, -1);
    });
  };

  if (status.isLoading) return <Spinner className="mx-auto mt-24 h-8 w-8" />;
  if (status.error) return <ErrorBox error={status.error} />;
  const s = status.data!;
  if (!s.connected) return <Connect serverUrl={s.server_url} error={s.error} />;

  let body: ReactNode;
  switch (sec.kind) {
    case "home":
      body = <HomeView go={go} />;
      break;
    case "library":
      body = <ListView path="/api/library?sort=recent&limit=200" title="Библиотека" ctx={{ type: "library", title: "Библиотека" }} empty="Библиотека пуста — добавьте музыку в Rubato" icon={<Library className="h-3.5 w-3.5" />} />;
      break;
    case "favorites":
      body = <ListView path="/api/favorites" title="Избранное" ctx={{ type: "favorites", title: "Избранное" }} empty="Нажмите ♥ у трека, чтобы он появился здесь" icon={<Heart className="h-3.5 w-3.5" />} />;
      break;
    case "history":
      body = <ListView path="/api/history?limit=200" title="История" ctx={{ type: "history", title: "История" }} empty="Вы ещё ничего не слушали" icon={<Clock className="h-3.5 w-3.5" />} />;
      break;
    case "playlists":
      body = <PlaylistsView go={go} />;
      break;
    case "playlist":
      body = <PlaylistView id={sec.id} back={back} />;
      break;
    case "mood":
      body = <MoodView id={sec.id} back={back} />;
      break;
    case "catalog":
      body = <CatalogView genre={sec.genre} go={(x) => setSec(x)} />;
      break;
    case "search":
      body = <SearchView q={sec.q} go={go} />;
      break;
  }

  return (
    <div className="-m-6 flex h-[calc(100%+3rem)]">
      <aside className="flex w-60 shrink-0 flex-col gap-1 border-r border-line bg-panel/40 p-3">
        <div className="mb-3 flex items-center gap-2 px-2 pt-1">
          <Disc3 className="h-5 w-5 text-accent-2" />
          <span className="font-semibold">Rubato</span>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (query.trim()) go({ kind: "search", q: query.trim() });
          }}
          className="relative mb-2"
        >
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <input className={cn(inputCls, "pl-9")} placeholder="Поиск музыки" value={query} onChange={(e) => setQuery(e.target.value)} />
        </form>
        {NAV.map(([k, label, icon]) => (
          <button
            key={k}
            onClick={() => {
              setStack([]);
              setSec({ kind: k } as Section);
            }}
            className={cn(
              "flex items-center gap-3 rounded-xl px-3 py-2 text-sm transition",
              sec.kind === k ? "bg-panel-2 text-white" : "text-muted hover:bg-panel-2/60 hover:text-white",
            )}
          >
            {icon}
            {label}
          </button>
        ))}
        <button
          onClick={() => startWave().catch((e) => toast({ kind: "error", title: "Волна не запустилась", text: errText(e) }))}
          className="mt-2 flex items-center gap-3 rounded-xl bg-gradient-to-r from-accent/30 to-fuchsia-500/20 px-3 py-2 text-sm font-medium hover:from-accent/40"
        >
          <Waves className="h-4 w-4 text-accent-2" /> Моя волна
        </button>
        <div className="mt-auto flex items-center gap-2 rounded-xl p-2">
          <Avatar name={s.user?.name ?? "?"} url={s.user?.avatar_url} size={32} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm">{s.user?.name ?? "Аккаунт Rubato"}</div>
            {s.user?.counts && <div className="truncate text-xs text-muted">{s.user.counts.library} в библиотеке</div>}
          </div>
          <button
            title="Выйти из Rubato"
            className="rounded-lg p-1.5 text-muted hover:bg-panel-2 hover:text-white"
            onClick={async () => {
              usePlayer.getState().stop();
              await music.logout();
              qc.invalidateQueries({ queryKey: ["music"] });
            }}
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </aside>
      <div className="min-w-0 flex-1 overflow-y-auto p-6">{body}</div>
    </div>
  );
}
