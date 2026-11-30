import { Upload } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Info, Modal, Toggle, cn, inputCls } from "../components/ui";
import { absUrl, requestBlob } from "../lib/api";
import { errText, useToast } from "../lib/toast";
import { studioApi, useFonts, useStudioInvalidate } from "./hooks";
import type { Style } from "./types";

function Color({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  return (
    <label className="flex items-center justify-between gap-3 text-sm">
      <span className="text-muted">{label}</span>
      <span className="flex items-center gap-2">
        <input type="color" value={value} onChange={(e) => onChange(e.target.value.toUpperCase())} className="h-8 w-10 cursor-pointer rounded-lg border border-line bg-transparent" />
        <span className="w-16 font-mono text-xs text-muted">{value}</span>
      </span>
    </label>
  );
}

function Seg<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-wrap rounded-xl bg-bg p-1">
      {options.map(([v, l]) => (
        <button key={v} onClick={() => onChange(v)} className={cn("flex-1 rounded-lg px-2.5 py-1 text-xs whitespace-nowrap", value === v ? "bg-accent text-white" : "text-muted hover:text-white")}>
          {l}
        </button>
      ))}
    </div>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-1.5 text-sm text-slate-300">
        {label}
        {hint && <Info text={hint} />}
      </div>
      {children}
    </div>
  );
}

export function FontSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const fonts = useFonts();
  const inv = useStudioInvalidate();
  const toast = useToast();
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <select className={inputCls} value={value} onChange={(e) => onChange(e.target.value)}>
          {fonts.data?.map((f) => (
            <option key={f.id} value={f.id}>
              {f.label}
            </option>
          ))}
        </select>
        <input
          ref={ref}
          type="file"
          accept=".ttf,.otf"
          hidden
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            try {
              const font = await studioApi.uploadFont(f);
              inv("fonts");
              onChange(font.id);
              toast({ kind: "success", title: "Шрифт добавлен", text: font.family });
            } catch (err) {
              toast({ kind: "error", title: "Шрифт не добавлен", text: errText(err) });
            }
          }}
        />
        <Button variant="ghost" title="Загрузить свой шрифт (TTF/OTF)" onClick={() => ref.current?.click()}>
          <Upload className="h-4 w-4" />
        </Button>
      </div>
      <img src={absUrl(`/api/studio/fonts/${encodeURIComponent(value)}/sample.png`)} alt="" className="h-7 max-w-full object-contain object-left opacity-90" />
    </div>
  );
}

/** Редактор стиля с живой карточкой-превью. Встроенный стиль сохраняется как копия. */
export function StyleEditor({ initial, onClose, onSaved }: { initial: Style; onClose: () => void; onSaved: (s: Style) => void }) {
  const [s, setS] = useState<Style>(() => (initial.builtin ? { ...initial, name: `${initial.name} (моя версия)` } : initial));
  const [card, setCard] = useState<string | null>(null);
  const [tab, setTab] = useState<"title" | "subs">("title");
  const [saving, setSaving] = useState(false);
  const inv = useStudioInvalidate();
  const toast = useToast();
  const t = s.title;
  const sb = s.subs;
  const setT = (p: Partial<Style["title"]>) => setS((x) => ({ ...x, title: { ...x.title, ...p } }));
  const setSb = (p: Partial<Style["subs"]>) => setS((x) => ({ ...x, subs: { ...x.subs, ...p } }));

  useEffect(() => {
    let url: string | null = null;
    const h = setTimeout(async () => {
      try {
        const { blob } = await requestBlob("/api/studio/style-card.jpg", { method: "POST", body: JSON.stringify(s) });
        url = URL.createObjectURL(blob);
        setCard((old) => {
          if (old) URL.revokeObjectURL(old);
          return url;
        });
      } catch {
        /* неверное значение в процессе ввода */
      }
    }, 250);
    return () => clearTimeout(h);
  }, [s]);

  const save = async () => {
    setSaving(true);
    try {
      const saved = initial.builtin ? await studioApi.createStyle({ ...s, builtin: false }) : await studioApi.updateStyle(s);
      inv("styles");
      toast({ kind: "success", title: initial.builtin ? "Создан ваш стиль" : "Стиль сохранён", text: saved.name });
      onSaved(saved);
    } catch (e) {
      toast({ kind: "error", title: "Не сохранено", text: errText(e) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={initial.builtin ? `Настроить «${initial.name}»` : `Стиль «${initial.name}»`} onClose={onClose} wide>
      <div className="grid grid-cols-1 gap-6 md:grid-cols-[260px_1fr]">
        <div className="space-y-3">
          <div className="aspect-[9/16] overflow-hidden rounded-2xl bg-bg ring-1 ring-line">{card && <img src={card} className="h-full w-full object-cover" alt="" />}</div>
          <p className="text-xs text-muted">Карточка обновляется на лету. Точный вид на вашем ролике — в предпросмотре Студии.</p>
        </div>
        <div className="space-y-4">
          <input className={cn(inputCls, "text-base font-semibold")} value={s.name} onChange={(e) => setS({ ...s, name: e.target.value })} />
          <Seg value={tab} onChange={setTab} options={[["title", "Заголовок"], ["subs", "Субтитры"]]} />

          {tab === "title" ? (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <div className="space-y-4">
                <Row label="Шрифт">
                  <FontSelect value={t.font} onChange={(v) => setT({ font: v })} />
                </Row>
                <Row label="Размер" hint="Максимальный размер; длинный заголовок автоматически уменьшается и переносится, чтобы влезть.">
                  <Seg value={t.size} onChange={(v) => setT({ size: v })} options={[["S", "S"], ["M", "M"], ["L", "L"], ["XL", "XL"]]} />
                </Row>
                <Row label="Анимация появления">
                  <Seg value={t.animation} onChange={(v) => setT({ animation: v })} options={[["pop", "Всплытие"], ["slide", "Выезд"], ["fade", "Плавно"], ["none", "Нет"]]} />
                </Row>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-muted">ЗАГЛАВНЫЕ БУКВЫ</span>
                  <Toggle checked={t.uppercase} onChange={(v) => setT({ uppercase: v })} />
                </div>
                <Row label="Строк максимум">
                  <Seg value={String(t.max_lines) as "1" | "2" | "3"} onChange={(v) => setT({ max_lines: Number(v) })} options={[["1", "1"], ["2", "2"], ["3", "3"]]} />
                </Row>
              </div>
              <div className="space-y-3">
                <Color label="Цвет текста" value={t.color} onChange={(v) => setT({ color: v })} />
                <div className="flex items-center justify-between text-sm">
                  <span className="text-muted">Градиент</span>
                  <Toggle checked={!!t.color2} onChange={(v) => setT({ color2: v ? "#FF3D00" : null })} />
                </div>
                {t.color2 && <Color label="Нижний цвет" value={t.color2} onChange={(v) => setT({ color2: v })} />}
                <Color label="Обводка" value={t.stroke_color} onChange={(v) => setT({ stroke_color: v })} />
                <label className="block space-y-1 text-sm">
                  <span className="flex justify-between text-muted">
                    Толщина обводки <span>{Math.round(t.stroke * 100)}%</span>
                  </span>
                  <input type="range" min={0} max={0.3} step={0.01} value={t.stroke} onChange={(e) => setT({ stroke: Number(e.target.value) })} className="w-full accent-[#8b5cf6]" />
                </label>
                <Row label="Тень">
                  <Seg value={t.shadow} onChange={(v) => setT({ shadow: v })} options={[["none", "Нет"], ["soft", "Мягкая"], ["hard", "Жёсткая"], ["glow", "Свечение"]]} />
                </Row>
                {t.shadow !== "none" && <Color label="Цвет тени" value={t.shadow_color} onChange={(v) => setT({ shadow_color: v })} />}
                <Row label="Плашка под текстом">
                  <Seg value={t.box} onChange={(v) => setT({ box: v })} options={[["none", "Нет"], ["rounded", "Скруглённая"], ["solid", "Прямая"]]} />
                </Row>
                {t.box !== "none" && <Color label="Цвет плашки" value={t.box_color} onChange={(v) => setT({ box_color: v })} />}
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <div className="space-y-4">
                <div className="flex items-center justify-between text-sm">
                  <span className="flex items-center gap-1.5 text-muted">
                    Субтитры по словам <Info text="Речь распознаётся автоматически (faster-whisper), текущее слово подсвечивается." />
                  </span>
                  <Toggle checked={sb.enabled} onChange={(v) => setSb({ enabled: v })} />
                </div>
                <Row label="Шрифт">
                  <FontSelect value={sb.font} onChange={(v) => setSb({ font: v })} />
                </Row>
                <label className="block space-y-1 text-sm">
                  <span className="flex justify-between text-muted">
                    Размер <span>{sb.size}</span>
                  </span>
                  <input type="range" min={36} max={140} value={sb.size} onChange={(e) => setSb({ size: Number(e.target.value) })} className="w-full accent-[#8b5cf6]" />
                </label>
                <Row label="Слов на экране">
                  <Seg value={String(sb.words_per_line) as "1"} onChange={(v) => setSb({ words_per_line: Number(v) })} options={[["1", "1"], ["2", "2"], ["3", "3"], ["4", "4"], ["5", "5"]]} />
                </Row>
                <Row label="Положение">
                  <Seg value={sb.position} onChange={(v) => setSb({ position: v })} options={[["high", "Выше"], ["middle", "Центр"], ["low", "Ниже"]]} />
                </Row>
              </div>
              <div className="space-y-3">
                <Color label="Цвет слов" value={sb.color} onChange={(v) => setSb({ color: v })} />
                <Color label="Подсветка текущего" value={sb.highlight} onChange={(v) => setSb({ highlight: v })} />
                <Color label="Обводка" value={sb.stroke_color} onChange={(v) => setSb({ stroke_color: v })} />
                <label className="block space-y-1 text-sm">
                  <span className="flex justify-between text-muted">
                    Толщина обводки <span>{sb.stroke}</span>
                  </span>
                  <input type="range" min={0} max={16} value={sb.stroke} onChange={(e) => setSb({ stroke: Number(e.target.value) })} className="w-full accent-[#8b5cf6]" />
                </label>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-muted">ЗАГЛАВНЫЕ</span>
                  <Toggle checked={sb.uppercase} onChange={(v) => setSb({ uppercase: v })} />
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-muted">«Прыжок» слова</span>
                  <Toggle checked={sb.animation === "pop"} onChange={(v) => setSb({ animation: v ? "pop" : "none" })} />
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-muted">Полоса прогресса внизу</span>
                  <Toggle checked={s.progress_bar} onChange={(v) => setS({ ...s, progress_bar: v })} />
                </div>
                {s.progress_bar && <Color label="Цвет полосы" value={s.progress_color} onChange={(v) => setS({ ...s, progress_color: v })} />}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 border-t border-line pt-4">
            <Button variant="ghost" onClick={onClose}>
              Отмена
            </Button>
            <Button variant="primary" onClick={save} loading={saving}>
              {initial.builtin ? "Сохранить как мой стиль" : "Сохранить"}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

