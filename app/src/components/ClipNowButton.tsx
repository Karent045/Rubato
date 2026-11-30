import { Crosshair } from "lucide-react";
import { useState } from "react";
import { api } from "../lib/api";
import { errText, useToast } from "../lib/toast";
import { cn } from "./ui";

/** «Клип сейчас!»: отметить момент в идущем эфире. Ролик соберётся из ~30 секунд до нажатия. */
export function ClipNowButton({ streamerId, className, big }: { streamerId: number; className?: string; big?: boolean }) {
  const push = useToast();
  const [flash, setFlash] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <button
      disabled={busy}
      title="Отметить момент: ролик соберётся из последних ~30 секунд эфира"
      onClick={async (e) => {
        e.stopPropagation();
        setBusy(true);
        try {
          await api.addMarker(streamerId);
          setFlash(true);
          setTimeout(() => setFlash(false), 900);
          push({ kind: "success", title: "📍 Момент отмечен", text: "Ролик появится после обработки этой части записи." });
        } catch (x) {
          push({ kind: "error", title: "Не получилось", text: errText(x) });
        } finally {
          setBusy(false);
        }
      }}
      className={cn(
        "group relative flex items-center justify-center gap-2 overflow-hidden rounded-xl bg-gradient-to-r from-rose-600 to-orange-500 font-semibold text-white shadow-lg shadow-rose-900/30 transition hover:brightness-110 active:scale-[0.97] disabled:opacity-60",
        big ? "px-5 py-3 text-base" : "px-3 py-2 text-sm",
        className,
      )}
    >
      <span className={cn("absolute inset-0 bg-white/40 opacity-0 transition-opacity", flash && "opacity-100")} />
      <Crosshair className={cn("h-4 w-4", busy && "animate-spin")} />
      Клип сейчас!
    </button>
  );
}
