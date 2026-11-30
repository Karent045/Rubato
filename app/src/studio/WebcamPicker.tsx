import { useRef, useState } from "react";
import { Button, Modal } from "../components/ui";
import { absUrl } from "../lib/api";
import type { WebcamRect } from "../lib/types";

/** Ручная разметка вебки: обведите рамкой область с лицом на кадре стрима. */
export function WebcamPicker({ clipId, initial, onClose, onSave }: { clipId: number; initial: WebcamRect | null; onClose: () => void; onSave: (r: WebcamRect) => void }) {
  const [rect, setRect] = useState<WebcamRect | null>(initial);
  const [at, setAt] = useState(3);
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; mode: "new" | "move"; start?: WebcamRect } | null>(null);

  const pos = (e: React.PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };
  const down = (e: React.PointerEvent) => {
    const p = pos(e);
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    const inside = rect && p.x >= rect.x && p.x <= rect.x + rect.w && p.y >= rect.y && p.y <= rect.y + rect.h;
    drag.current = inside ? { ...p, mode: "move", start: rect! } : { ...p, mode: "new" };
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const p = pos(e);
    if (d.mode === "new") {
      setRect({ x: Math.min(d.x, p.x), y: Math.min(d.y, p.y), w: Math.max(0.02, Math.abs(p.x - d.x)), h: Math.max(0.02, Math.abs(p.y - d.y)) });
    } else if (d.start) {
      const s = d.start;
      setRect({ ...s, x: Math.min(1 - s.w, Math.max(0, s.x + p.x - d.x)), y: Math.min(1 - s.h, Math.max(0, s.y + p.y - d.y)) });
    }
  };
  const r4 = (v: number) => Math.round(v * 10000) / 10000;

  return (
    <Modal title="Где вебка стримера?" onClose={onClose} wide>
      <div className="space-y-4">
        <p className="text-sm text-muted">Обведите рамкой область вебки (зажмите и тяните). Рамку можно перетаскивать. Эта часть кадра пойдёт в верх ролика, игра — вниз.</p>
        <div ref={box} className="relative cursor-crosshair touch-none select-none overflow-hidden rounded-xl bg-black" onPointerDown={down} onPointerMove={move} onPointerUp={() => (drag.current = null)}>
          <img src={absUrl(`/api/clips/${clipId}/frame.jpg?at=${at}`)} alt="" className="pointer-events-none block w-full" draggable={false} />
          {rect && (
            <div
              className="absolute cursor-move border-2 border-accent-2 bg-accent/15 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]"
              style={{ left: `${rect.x * 100}%`, top: `${rect.y * 100}%`, width: `${rect.w * 100}%`, height: `${rect.h * 100}%` }}
            >
              <span className="absolute -top-6 left-0 rounded bg-accent px-1.5 text-xs">Вебка</span>
            </div>
          )}
        </div>
        <div className="flex items-center gap-3">
          <span className="text-sm text-muted">Кадр</span>
          <input type="range" min={0} max={60} value={at} onChange={(e) => setAt(Number(e.target.value))} className="flex-1 accent-[#8b5cf6]" />
          <span className="w-10 text-sm text-muted">{at} с</span>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Отмена
          </Button>
          <Button variant="primary" disabled={!rect || rect.w < 0.03 || rect.h < 0.03} onClick={() => rect && onSave({ x: r4(rect.x), y: r4(rect.y), w: r4(rect.w), h: r4(rect.h) })}>
            Сохранить область
          </Button>
        </div>
      </div>
    </Modal>
  );
}
