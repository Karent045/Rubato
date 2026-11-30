import { useEffect, useRef } from "react";
import { api, isTauri } from "../lib/api";
import { useOverview, useSettings } from "../lib/hooks";
import { errText, useToast } from "../lib/toast";

/** Связка с оболочкой Windows: трей, автозапуск, «Клип сейчас!» из меню трея. */
export function SystemBridge() {
  const { data: settings } = useSettings();
  const { data: overview } = useOverview();
  const push = useToast();
  const live = useRef<number[]>([]);
  live.current = (overview ?? [])
    .filter((o) => o.stages.find((x) => x.kind === "record")?.task?.progress?.live)
    .map((o) => o.streamer.id);

  useEffect(() => {
    if (!isTauri() || !settings) return;
    import("@tauri-apps/api/core").then(({ invoke }) =>
      invoke("apply_system_prefs", { minimizeToTray: settings.minimize_to_tray, autostart: settings.autostart }).catch((e) =>
        push({ kind: "error", title: "Автозапуск", text: errText(e) }),
      ),
    );
  }, [settings?.minimize_to_tray, settings?.autostart, push, settings]);

  useEffect(() => {
    if (!isTauri()) return;
    let off: (() => void) | undefined;
    import("@tauri-apps/api/event").then(async ({ listen }) => {
      off = await listen("tray-clip-now", async () => {
        if (!live.current.length) {
          notifyNative("Clip Farm", "Сейчас никто не в эфире");
          return;
        }
        await Promise.all(live.current.map((id) => api.addMarker(id).catch(() => null)));
        notifyNative("📍 Момент отмечен", "Ролик появится после обработки части записи");
      });
    });
    return () => off?.();
  }, []);
  return null;
}

/** Системное уведомление Windows — только когда окно скрыто/не в фокусе (иначе хватает тоста). */
export async function notifyNative(title: string, body: string, onlyHidden = false): Promise<void> {
  if (!isTauri()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  if (onlyHidden && !(await invoke<boolean>("window_hidden").catch(() => false))) return;
  await invoke("notify", { title, body }).catch(() => undefined);
}
