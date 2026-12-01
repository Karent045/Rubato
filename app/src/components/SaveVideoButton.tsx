import { Check, Download, Loader2 } from "lucide-react";
import { useState } from "react";
import { mediaUrl } from "../lib/api";
import { cn } from "./ui";

/** Сохранить ролик на устройство.
 *  iPhone/Android: системное «Поделиться» с файлом → «Сохранить видео» (в Фото/Галерею).
 *  Шаг 1 скачивает файл, шаг 2 открывает меню: iOS разрешает его только сразу после нажатия.
 *  Компьютер: обычное скачивание файла. */
export function SaveVideoButton({ clipId, title, version, className }: { clipId: number; title: string; version?: string | null; className?: string }) {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const name = `${(title || `clip_${clipId}`).replace(/[\\/:*?"<>|]+/g, "").slice(0, 60).trim() || `clip_${clipId}`}.mp4`;
  const mobileShare = typeof navigator !== "undefined" && "canShare" in navigator && /iPhone|iPad|Android/i.test(navigator.userAgent);

  const download = () => {
    const a = document.createElement("a");
    const url = new URL(mediaUrl(`/api/clips/${clipId}/video`, version ?? undefined));
    url.searchParams.set("download", "1");
    a.href = url.toString();
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setDone(true);
  };

  const onClick = async () => {
    setErr(null);
    if (!mobileShare) return download();
    if (file) {
      try {
        await navigator.share({ files: [file], title });
        setDone(true);
      } catch (e) {
        if ((e as Error).name !== "AbortError") download();
      }
      return;
    }
    setBusy(true);
    try {
      const r = await fetch(mediaUrl(`/api/clips/${clipId}/video`, version ?? undefined));
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const f = new File([await r.blob()], name, { type: "video/mp4" });
      if (navigator.canShare?.({ files: [f] })) setFile(f);
      else download();
    } catch (e) {
      setErr("Не удалось скачать: " + (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={cn("space-y-1", className)}>
      <button
        onClick={onClick}
        disabled={busy}
        className={cn(
          "flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition active:scale-[0.98] disabled:opacity-60",
          file ? "bg-emerald-600 text-white hover:bg-emerald-500" : "border border-line bg-panel-2 hover:border-accent/60",
        )}
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : done ? <Check className="h-4 w-4" /> : <Download className="h-4 w-4" />}
        {busy ? "Готовлю видео…" : file ? "Сохранить в Фото / Файлы" : done ? "Сохранено — ещё раз?" : "Сохранить видео"}
      </button>
      {file && !done && <div className="text-center text-[11px] text-muted">Нажмите ещё раз → «Сохранить видео»</div>}
      {err && <div className="text-center text-[11px] text-red-300">{err}</div>}
    </div>
  );
}
