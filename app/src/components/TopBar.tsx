import { Disc3, LayoutGrid, Plus, ScrollText, Send, Settings, Sprout, UserCircle2 } from "lucide-react";
import { usePlayer } from "../music/player";
import { useDashboard } from "../lib/hooks";
import type { StreamerOverview } from "../lib/types";
import type { View } from "../App";
import { Avatar, cn } from "./ui";

export const isLive = (o: StreamerOverview) => !!o.stages.find((s) => s.kind === "record")?.task?.progress?.live;

function dotColor(o: StreamerOverview) {
  if (!o.streamer.enabled) return "bg-slate-500";
  if (isLive(o)) return "bg-red-500 animate-pulse";
  if (o.stages.some((s) => s.state === "error")) return "bg-red-500";
  if (o.stages.some((s) => s.state === "running")) return "bg-sky-400";
  if (o.problems.length) return "bg-amber-400";
  return "bg-emerald-400";
}

export function TopBar({
  view,
  setView,
  streamers,
  onAdd,
}: {
  view: View;
  setView: (v: View) => void;
  streamers: StreamerOverview[];
  onAdd: () => void;
}) {
  const tab = (active: boolean) =>
    cn(
      "flex shrink-0 items-center gap-2 rounded-xl px-3 py-1.5 text-sm transition-colors",
      active ? "bg-panel-2 text-white ring-1 ring-line" : "text-muted hover:bg-panel-2/60 hover:text-slate-200",
    );

  const dash = useDashboard();
  const musicPlaying = usePlayer((s) => s.playing);
  const inFlight = (dash.data?.queued ?? 0) + (dash.data?.publishing ?? 0);
  const alert = (dash.data?.failed_24h ?? 0) + (dash.data?.accounts_need_attention ?? 0);

  return (
    <header className="flex h-14 items-center gap-2 border-b border-line bg-panel/80 px-2 backdrop-blur sm:gap-3 sm:px-4">
      <div className="flex shrink-0 items-center gap-2 pr-2 font-semibold">
        <Sprout className="h-5 w-5 text-accent-2" />
        <span className="hidden sm:inline">Clip Farm</span>
      </div>

      <nav className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
        <button className={tab(view.kind === "overview")} onClick={() => setView({ kind: "overview" })}>
          <LayoutGrid className="h-4 w-4" />
          Обзор
        </button>
        {streamers.map((o) => (
          <button
            key={o.streamer.id}
            className={tab((view.kind === "streamer" || view.kind === "studio" || view.kind === "timeline") && view.id === o.streamer.id)}
            onClick={() => setView({ kind: "streamer", id: o.streamer.id })}
            title={o.streamer.login}
          >
            <span className="relative">
              <Avatar name={o.streamer.display_name} url={o.streamer.avatar_url} size={22} />
              <span className={cn("absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-panel", dotColor(o))} />
            </span>
            <span className="max-w-32 truncate">{o.streamer.display_name}</span>
          </button>
        ))}
        <button
          onClick={onAdd}
          className="flex shrink-0 items-center gap-1.5 rounded-xl border border-dashed border-line px-3 py-1.5 text-sm text-muted hover:border-accent hover:text-accent-2"
        >
          <Plus className="h-4 w-4" />
          <span className="hidden sm:inline">Добавить стримера</span>
        </button>
      </nav>

      <div className="flex shrink-0 items-center gap-1">
        <button className={tab(view.kind === "music")} onClick={() => setView({ kind: "music" })} title="Музыка (Rubato)">
          <Disc3 className={cn("h-4 w-4", musicPlaying && "animate-spin [animation-duration:3s] text-accent-2")} />
          <span className="hidden md:inline">Музыка</span>
        </button>
        <button className={tab(view.kind === "publishing")} onClick={() => setView({ kind: "publishing" })} title="Публикации">
          <Send className="h-4 w-4" />
          <span className="hidden md:inline">Публикации</span>
          {inFlight > 0 && <span className="rounded-full bg-accent px-1.5 text-[11px] font-semibold text-white">{inFlight}</span>}
          {alert > 0 && <span className="h-2 w-2 rounded-full bg-red-500" />}
        </button>
        <button className={tab(view.kind === "accounts")} onClick={() => setView({ kind: "accounts" })} title="Аккаунты">
          <UserCircle2 className="h-4 w-4" />
          {(dash.data?.accounts_need_attention ?? 0) > 0 && <span className="h-2 w-2 rounded-full bg-red-500" />}
        </button>
        <button className={tab(view.kind === "logs")} onClick={() => setView({ kind: "logs" })} title="Журнал">
          <ScrollText className="h-4 w-4" />
        </button>
        <button className={tab(view.kind === "settings")} onClick={() => setView({ kind: "settings" })} title="Настройки">
          <Settings className="h-4 w-4" />
        </button>
      </div>
    </header>
  );
}
