import { useEffect, useState } from "react";
import { AddStreamerModal } from "./components/AddStreamerModal";
import { SystemBridge } from "./components/SystemBridge";
import { TopBar } from "./components/TopBar";
import { ErrorBox, Spinner } from "./components/ui";
import { useOverview } from "./lib/hooks";
import { EventsWatcher } from "./lib/toast";
import { MusicPage } from "./music/MusicPage";
import { PlayerBar } from "./music/PlayerBar";
import { AccountsPage } from "./pages/AccountsPage";
import { LogsPage } from "./pages/LogsPage";
import { PublishingPage } from "./pages/PublishingPage";
import { StudioPage } from "./studio/StudioPage";
import { TimelinePage } from "./pages/TimelinePage";
import { OverviewPage } from "./pages/OverviewPage";
import { SettingsPage } from "./pages/SettingsPage";
import { StreamerPage } from "./pages/StreamerPage";

export type View =
  | { kind: "overview" }
  | { kind: "streamer"; id: number }
  | { kind: "settings" }
  | { kind: "logs" }
  | { kind: "publishing" }
  | { kind: "accounts" }
  | { kind: "music" }
  | { kind: "studio"; id: number }
  | { kind: "timeline"; id: number; stream: string };

export default function App() {
  const [view, setView] = useState<View>({ kind: "overview" });
  const [adding, setAdding] = useState(false);
  const overview = useOverview();
  const streamers = overview.data ?? [];

  // Если открытого стримера удалили — возвращаемся на обзор.
  useEffect(() => {
    if ((view.kind === "streamer" || view.kind === "studio" || view.kind === "timeline") && overview.data && !overview.data.some((o) => o.streamer.id === view.id)) {
      setView({ kind: "overview" });
    }
  }, [view, overview.data]);

  let content;
  if (view.kind === "settings") content = <SettingsPage />;
  else if (view.kind === "publishing") content = <PublishingPage onOpenStreamer={(id) => setView({ kind: "streamer", id })} />;
  else if (view.kind === "accounts") content = <AccountsPage />;
  else if (view.kind === "music") content = <MusicPage />;
  else if (view.kind === "timeline")
    content = <TimelinePage streamerId={view.id} streamId={view.stream} onBack={() => setView({ kind: "streamer", id: view.id })} />;
  else if (view.kind === "studio") content = <StudioPage streamerId={view.id} onBack={() => setView({ kind: "streamer", id: view.id })} />;
  else if (view.kind === "logs") content = <LogsPage streamers={streamers} />;
  else if (view.kind === "streamer")
    content = (
      <StreamerPage
        id={view.id}
        onDeleted={() => setView({ kind: "overview" })}
        onStudio={() => setView({ kind: "studio", id: view.id })}
        onTimeline={(stream) => setView({ kind: "timeline", id: view.id, stream })}
      />
    );
  else if (overview.isLoading) content = <Spinner className="mx-auto mt-20 h-8 w-8" />;
  else if (overview.error) content = <ErrorBox error={overview.error} />;
  else
    content = (
      <OverviewPage
        data={streamers}
        onOpen={(id) => setView({ kind: "streamer", id })}
        onAdd={() => setAdding(true)}
        onPublishing={() => setView({ kind: "publishing" })}
        onAccounts={() => setView({ kind: "accounts" })}
      />
    );

  return (
    <div className="flex h-full flex-col">
      <EventsWatcher />
      <SystemBridge />
      <TopBar view={view} setView={setView} streamers={streamers} onAdd={() => setAdding(true)} />
      <main className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-6">{content}</main>
      <PlayerBar />
      {adding && (
        <AddStreamerModal
          onClose={() => setAdding(false)}
          onCreated={(id) => {
            setAdding(false);
            setView({ kind: "streamer", id });
          }}
        />
      )}
    </div>
  );
}
