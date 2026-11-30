import { ArrowLeft, Clapperboard, Crop, Film, ImagePlus, Loader2, Megaphone, Palette, Pencil, ScanFace, Sparkles, Trash2, Type, Upload, Wand2 } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Badge, Button, Card, ErrorBox, Info, Spinner, Toggle, cn, inputBase } from "../components/ui";
import { absUrl, requestBlob } from "../lib/api";
import { useClipsLive, useStreamer, useUpdateStreamer } from "../lib/hooks";
import { errText, useToast } from "../lib/toast";
import type { EditSettings } from "../lib/types";
import { studioApi, useBanners, useCaps, useRenderActions, useStudioInvalidate, useStyles } from "./hooks";
import { StyleEditor } from "./StyleEditor";
import type { Style } from "./types";
import { WebcamPicker } from "./WebcamPicker";

type Tab = "style" | "layout" | "banner" | "text";

function Seg<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="flex rounded-xl bg-bg p-1">
      {options.map(([v, l]) => (
        <button key={v} onClick={() => onChange(v)} className={cn("flex-1 whitespace-nowrap rounded-lg px-3 py-1.5 text-sm", value === v ? "bg-accent text-white" : "text-muted hover:text-white")}>
          {l}
        </button>
      ))}
    </div>
  );
}

function Slider({ label, value, min, max, step = 1, suffix = "", onChange, hint }: { label: string; value: number; min: number; max: number; step?: number; suffix?: string; onChange: (v: number) => void; hint?: string }) {
  return (
    <label className="block space-y-1.5">
      <span className="flex items-center justify-between text-sm">
        <span className="flex items-center gap-1.5 text-slate-300">
          {label}
          {hint && <Info text={hint} />}
        </span>
        <span className="tabular-nums text-muted">
          {value}
          {suffix}
        </span>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full accent-[#8b5cf6]" />
    </label>
  );
}

function Section({ title, children, hint }: { title: string; children: ReactNode; hint?: string }) {
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted">
        {title}
        {hint && <Info text={hint} />}
      </div>
      {children}
    </div>
  );
}

const hash = (o: unknown) => {
  const s = JSON.stringify(o);
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return h >>> 0;
};

// ---------- вкладки ----------

function StyleTab({ es, set, onEdit }: { es: EditSettings; set: (p: Partial<EditSettings>) => void; onEdit: (s: Style) => void }) {
  const styles = useStyles();
  const inv = useStudioInvalidate();
  const toast = useToast();
  if (!styles.data) return <Spinner />;
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">Как будут выглядеть заголовок и субтитры. Выберите готовый стиль или настройте его под себя — шрифт, цвета, обводку, тень, анимацию.</p>
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-3">
        {styles.data.map((s) => {
          const on = es.style_id === s.id;
          return (
            <div key={s.id} className={cn("group relative overflow-hidden rounded-2xl ring-1 transition", on ? "ring-2 ring-accent" : "ring-line hover:ring-accent/50")}>
              <button onClick={() => set({ style_id: s.id })} className="block w-full text-left">
                <img src={absUrl(`/api/studio/styles/${s.id}/card.jpg?v=${hash(s)}`)} alt="" className="aspect-[9/14] w-full object-cover object-top" loading="lazy" />
                <div className="space-y-0.5 bg-panel-2 p-2.5">
                  <div className="flex items-center gap-1.5 text-sm font-semibold">
                    {s.name}
                    {!s.builtin && <Badge tone="violet">мой</Badge>}
                  </div>
                  <div className="line-clamp-2 text-xs text-muted">{s.description || "Ваш стиль"}</div>
                </div>
              </button>
              {on && <span className="absolute left-2 top-2 rounded-full bg-accent px-2 py-0.5 text-xs font-semibold">Выбран</span>}
              <div className="absolute right-2 top-2 flex gap-1 opacity-0 transition group-hover:opacity-100">
                <button className="rounded-lg bg-black/70 p-1.5 hover:bg-black" title={s.builtin ? "Настроить (создаст копию)" : "Редактировать"} onClick={() => onEdit(s)}>
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                {!s.builtin && (
                  <button
                    className="rounded-lg bg-black/70 p-1.5 text-red-300 hover:bg-black"
                    title="Удалить"
                    onClick={async () => {
                      await studioApi.deleteStyle(s.id).catch((e) => toast({ kind: "error", title: "Ошибка", text: errText(e) }));
                      if (es.style_id === s.id) set({ style_id: "hype_yellow" });
                      inv("styles");
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const LAYOUTS: [EditSettings["template"], string, string][] = [
  ["webcam_top", "Вебка сверху + игра", "Как в топовых нарезках: лицо стримера сверху, игра снизу"],
  ["blur_center", "Размытый фон", "Видео целиком по центру на размытом фоне"],
  ["crop", "Кроп по центру", "Центр кадра на весь экран"],
];

function LayoutIcon({ kind }: { kind: EditSettings["template"] }) {
  return (
    <div className="mx-auto flex h-24 w-14 flex-col overflow-hidden rounded-lg bg-bg ring-1 ring-line">
      {kind === "webcam_top" ? (
        <>
          <div className="flex h-1/3 items-center justify-center bg-sky-500/40">
            <ScanFace className="h-4 w-4" />
          </div>
          <div className="flex-1 bg-amber-500/40" />
        </>
      ) : kind === "blur_center" ? (
        <div className="flex h-full items-center bg-amber-500/15 blur-[0.3px]">
          <div className="h-1/3 w-full bg-amber-500/50" />
        </div>
      ) : (
        <div className="h-full bg-amber-500/45" />
      )}
    </div>
  );
}

function LayoutTab({ es, set, streamerId, clipId }: { es: EditSettings; set: (p: Partial<EditSettings>) => void; streamerId: number; clipId: number | null }) {
  const [picker, setPicker] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const toast = useToast();
  const rect = es.webcam_mode === "manual" ? es.webcam_rect : es.webcam_auto;
  return (
    <div className="space-y-6">
      <Section title="Раскладка кадра" hint="Вертикальные исходники (уже 9:16) не перекраиваются — на них просто накладывается оформление.">
        <div className="grid grid-cols-3 gap-3">
          {LAYOUTS.map(([k, name, desc]) => (
            <button key={k} onClick={() => set({ template: k })} className={cn("space-y-2 rounded-2xl p-3 text-center ring-1 transition", es.template === k ? "bg-accent/10 ring-2 ring-accent" : "ring-line hover:ring-accent/50")}>
              <LayoutIcon kind={k} />
              <div className="text-sm font-medium">{name}</div>
              <div className="text-xs text-muted">{desc}</div>
            </button>
          ))}
        </div>
      </Section>
      {es.template === "webcam_top" && (
        <>
          <Section title="Вебка" hint="Clip Farm сам находит лицо стримера нейросетью. Если ошибся — обведите вебку вручную.">
            <div className="flex items-center gap-3 rounded-2xl bg-bg p-4">
              <ScanFace className={cn("h-8 w-8", rect ? "text-emerald-400" : "text-muted")} />
              <div className="min-w-0 flex-1 text-sm">
                {rect ? (
                  <>
                    <div className="font-medium">{es.webcam_mode === "manual" ? "Задана вручную" : "Найдена автоматически"}</div>
                    <div className="text-xs text-muted">
                      {Math.round(rect.w * 100)}×{Math.round(rect.h * 100)}% кадра, отступ {Math.round(rect.x * 100)}% / {Math.round(rect.y * 100)}%
                    </div>
                  </>
                ) : (
                  <div className="text-muted">Ещё не определена — найдётся при первом монтаже</div>
                )}
              </div>
              <Button
                loading={detecting}
                disabled={!clipId}
                onClick={async () => {
                  setDetecting(true);
                  try {
                    const r = await studioApi.detectWebcam(streamerId);
                    if (r.found && r.rect) {
                      set({ webcam_auto: r.rect, webcam_mode: "auto" });
                      toast({ kind: "success", title: "Вебка найдена" });
                    } else toast({ kind: "error", title: "Лицо не найдено", text: "Укажите вебку вручную." });
                  } catch (e) {
                    toast({ kind: "error", title: "Ошибка", text: errText(e) });
                  } finally {
                    setDetecting(false);
                  }
                }}
              >
                <Wand2 className="h-4 w-4" /> Найти
              </Button>
              <Button disabled={!clipId} onClick={() => setPicker(true)}>
                <Crop className="h-4 w-4" /> Вручную
              </Button>
            </div>
          </Section>
          <Slider label="Высота вебки" suffix="%" min={20} max={50} value={es.cam_height_pct} onChange={(v) => set({ cam_height_pct: v })} hint="Какую часть экрана сверху занимает вебка. В популярных нарезках — около трети." />
        </>
      )}
      {picker && clipId && (
        <WebcamPicker
          clipId={clipId}
          initial={rect}
          onClose={() => setPicker(false)}
          onSave={(r) => {
            set({ webcam_rect: r, webcam_mode: "manual" });
            setPicker(false);
          }}
        />
      )}
    </div>
  );
}

function BannerTab({ es, set }: { es: EditSettings; set: (p: Partial<EditSettings>) => void }) {
  const banners = useBanners();
  const inv = useStudioInvalidate();
  const toast = useToast();
  const ref = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const upload = async (files: FileList | File[]) => {
    setUploading(true);
    for (const f of Array.from(files)) {
      try {
        const b = await studioApi.uploadBanner(f);
        inv("banners");
        set({ banner_id: b.id, banner_enabled: true });
        toast({ kind: "success", title: "Баннер добавлен", text: b.name });
      } catch (e) {
        toast({ kind: "error", title: `Не добавлен: ${f.name}`, text: errText(e) });
      }
    }
    setUploading(false);
  };
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between rounded-2xl bg-gradient-to-r from-accent/20 to-fuchsia-500/10 p-4">
        <div>
          <div className="font-semibold">Рекламный баннер в середине ролика</div>
          <div className="text-sm text-muted">Карточка выезжает поверх игры на несколько секунд — как в вашем примере</div>
        </div>
        <Toggle checked={es.banner_enabled} onChange={(v) => set({ banner_enabled: v })} label="Баннер" />
      </div>

      <Section title="Ваши баннеры" hint="PNG/JPG/WebP — картинка; GIF, MP4, WebM, MOV — анимированный баннер. PNG с прозрачностью вставляется без рамки и тени.">
        <div
          className="grid grid-cols-2 gap-3 lg:grid-cols-3"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            if (e.dataTransfer.files.length) upload(e.dataTransfer.files);
          }}
        >
          {banners.data?.map((b) => {
            const on = es.banner_id === b.id;
            return (
              <div key={b.id} className={cn("group relative overflow-hidden rounded-xl bg-bg ring-1", on ? "ring-2 ring-accent" : "ring-line hover:ring-accent/50")}>
                <button className="block w-full text-left" onClick={() => set({ banner_id: b.id, banner_enabled: true })}>
                  <div className="flex aspect-video items-center justify-center bg-[repeating-conic-gradient(#1c2030_0_25%,#151821_0_50%)] bg-[length:16px_16px]">
                    <img src={absUrl(`/api/studio/banners/${b.id}/thumb.jpg`)} alt="" className="max-h-full max-w-full object-contain" />
                  </div>
                  <div className="flex items-center gap-1.5 p-2 text-xs">
                    <span className="min-w-0 flex-1 truncate font-medium">{b.name}</span>
                    <Badge tone={b.kind === "image" ? "gray" : "violet"}>{b.kind === "image" ? "картинка" : b.kind === "gif" ? "GIF" : `видео ${Math.round(b.duration_s ?? 0)}с`}</Badge>
                  </div>
                </button>
                <button
                  className="absolute right-1.5 top-1.5 rounded-lg bg-black/70 p-1.5 text-red-300 opacity-0 transition hover:bg-black group-hover:opacity-100"
                  title="Удалить баннер"
                  onClick={async () => {
                    await studioApi.deleteBanner(b.id);
                    if (on) set({ banner_id: null, banner_enabled: false });
                    inv("banners");
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}
          <button
            onClick={() => ref.current?.click()}
            className="flex aspect-video flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-line text-sm text-muted transition hover:border-accent hover:text-white"
          >
            {uploading ? <Loader2 className="h-6 w-6 animate-spin" /> : <ImagePlus className="h-6 w-6" />}
            Загрузить баннер
            <span className="text-xs">или перетащите файл</span>
          </button>
          <input ref={ref} type="file" hidden multiple accept="image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm,video/quicktime" onChange={(e) => e.target.files && upload(e.target.files)} />
        </div>
      </Section>

      {es.banner_enabled && es.banner_id && (
        <>
          <Section title="Когда показывать">
            <Seg value={es.banner_start} onChange={(v) => set({ banner_start: v })} options={[["middle", "В середине"], ["after_hook", "После хука (3 с)"], ["custom", "Своё время"]]} />
            {es.banner_start === "custom" && <Slider label="С какой секунды" suffix=" с" min={0} max={120} step={0.5} value={es.banner_at_s} onChange={(v) => set({ banner_at_s: v })} />}
            <Slider label="Длительность показа" suffix=" с" min={2} max={15} step={0.5} value={es.banner_duration_s} onChange={(v) => set({ banner_duration_s: v })} />
          </Section>
          <Section title="Как выглядит">
            <Seg value={es.banner_anim} onChange={(v) => set({ banner_anim: v })} options={[["slide", "Выезд сбоку"], ["pop", "Всплытие"], ["fade", "Плавно"], ["none", "Сразу"]]} />
            <Slider label="Ширина" suffix="%" min={40} max={100} value={es.banner_width_pct} onChange={(v) => set({ banner_width_pct: v })} />
            <div className="flex items-center justify-between text-sm">
              <span className="flex items-center gap-1.5 text-slate-300">
                Положение по высоте <Info text="«Авто» — по центру игровой части, как в примере. Иначе — своя высота." />
              </span>
              <Seg value={es.banner_y_pct == null ? "auto" : "custom"} onChange={(v) => set({ banner_y_pct: v === "auto" ? null : 55 })} options={[["auto", "Авто"], ["custom", "Своё"]]} />
            </div>
            {es.banner_y_pct != null && <Slider label="Центр баннера" suffix="% от верха" min={8} max={92} value={es.banner_y_pct} onChange={(v) => set({ banner_y_pct: v })} />}
            <Slider label="Скругление углов" suffix=" px" min={0} max={80} value={es.banner_radius} onChange={(v) => set({ banner_radius: v })} />
          </Section>
        </>
      )}
    </div>
  );
}

function TextTab({ es, set, whisper }: { es: EditSettings; set: (p: Partial<EditSettings>) => void; whisper: boolean | undefined }) {
  return (
    <div className="space-y-6">
      <Section title="Заголовок-хук" hint="Берётся из заголовка ролика. Длинный текст сам уменьшается и переносится.">
        <Seg value={es.title_mode} onChange={(v) => set({ title_mode: v })} options={[["always", "Весь ролик"], ["hook", "Первые 3 с"], ["off", "Без заголовка"]]} />
      </Section>
      <Section title="Субтитры">
        <div className="flex items-center justify-between rounded-2xl bg-bg p-4 text-sm">
          <div>
            <div className="font-medium">Субтитры по словам</div>
            <div className="text-xs text-muted">Распознаются из речи автоматически, текущее слово подсвечено</div>
          </div>
          <Toggle checked={es.subtitles} onChange={(v) => set({ subtitles: v })} />
        </div>
        {es.subtitles && whisper === false && (
          <div className="rounded-xl bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
            Модуль распознавания речи не установлен — субтитры будут пропущены. Установите его командой <code className="select-text">pip install faster-whisper</code> в папке backend. В предпросмотре показан образец.
          </div>
        )}
      </Section>
      <Section title="Монтаж">
        <div className="flex items-center justify-between text-sm">
          <span className="flex items-center gap-1.5 text-slate-300">
            Монтировать новые ролики автоматически <Info text="Каждый добавленный ролик сразу собирается в этом оформлении." />
          </span>
          <Toggle checked={es.auto_render} onChange={(v) => set({ auto_render: v })} />
        </div>
        <div className="flex items-center justify-between text-sm">
          <span className="flex items-center gap-1.5 text-slate-300">
            Качество <Info text="«Быстро» — в 2–3 раза быстрее, разница почти незаметна. На видеокартах NVIDIA используется аппаратное кодирование." />
          </span>
          <div className="w-56">
            <Seg value={es.quality} onChange={(v) => set({ quality: v })} options={[["fast", "Быстро"], ["best", "Максимум"]]} />
          </div>
        </div>
      </Section>
    </div>
  );
}

// ---------- предпросмотр ----------

function Preview({ streamerId, es, styleOverride, clipId, setClipId }: { streamerId: number; es: EditSettings; styleOverride: Style | null; clipId: number | null; setClipId: (id: number) => void }) {
  const clips = useClipsLive(streamerId);
  const [at, setAt] = useState(2);
  const [img, setImg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [meta, setMeta] = useState<{ duration: number; banner: [number, number] | null; notes: string[]; layout: string }>({ duration: 30, banner: null, notes: [], layout: "" });
  const seq = useRef(0);
  const list = clips.data ?? [];

  useEffect(() => {
    if (!clipId) return;
    const my = ++seq.current;
    const h = setTimeout(async () => {
      setLoading(true);
      try {
        const { blob, headers } = await requestBlob("/api/studio/preview.jpg", {
          method: "POST",
          body: JSON.stringify({ streamer_id: streamerId, clip_id: clipId, at_s: at, edit: es, style: styleOverride }),
        });
        if (my !== seq.current) return;
        const url = URL.createObjectURL(blob);
        setImg((old) => {
          if (old) URL.revokeObjectURL(old);
          return url;
        });
        const b = headers.get("X-Banner");
        setMeta({
          duration: Number(headers.get("X-Duration") || 30),
          banner: b ? (b.split(",").map(Number) as [number, number]) : null,
          notes: decodeURIComponent(headers.get("X-Notes") || "").split("|").filter(Boolean),
          layout: headers.get("X-Layout") || "",
        });
        setErr(null);
      } catch (e) {
        if (my === seq.current) setErr(errText(e));
      } finally {
        if (my === seq.current) setLoading(false);
      }
    }, 350);
    return () => clearTimeout(h);
  }, [streamerId, clipId, at, es, styleOverride]);

  if (!list.length) {
    return (
      <Card className="flex aspect-[9/16] flex-col items-center justify-center gap-3 text-center">
        <Film className="h-10 w-10 text-muted" />
        <div className="font-medium">Добавьте ролик</div>
        <p className="text-sm text-muted">Перетащите видео со стрима в галерею стримера — здесь появится живой предпросмотр.</p>
      </Card>
    );
  }
  const dur = meta.duration || 30;
  return (
    <div className="space-y-3">
      <select className={cn(inputBase, "w-full")} value={clipId ?? ""} onChange={(e) => setClipId(Number(e.target.value))}>
        {list.map((c) => (
          <option key={c.id} value={c.id}>
            {c.title || `Ролик #${c.id}`}
          </option>
        ))}
      </select>
      <div className="relative mx-auto aspect-[9/16] w-full max-w-[340px] overflow-hidden rounded-[28px] border-[6px] border-black bg-black shadow-2xl shadow-accent/10 ring-1 ring-line">
        {img && <img src={img} alt="" className="h-full w-full object-cover" />}
        {loading && (
          <div className="absolute right-3 top-3 rounded-full bg-black/60 p-1.5">
            <Loader2 className="h-4 w-4 animate-spin" />
          </div>
        )}
        {err && !img && <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-red-300">{err}</div>}
      </div>
      <div className="mx-auto max-w-[340px] space-y-1">
        <div className="relative h-2 rounded-full bg-line">
          {meta.banner && (
            <div
              className="absolute top-0 h-2 rounded-full bg-fuchsia-500/70"
              style={{ left: `${(meta.banner[0] / dur) * 100}%`, width: `${(meta.banner[1] / dur) * 100}%` }}
              title="Здесь показывается баннер"
            />
          )}
          <input type="range" min={0} max={Math.max(1, dur - 0.1)} step={0.1} value={Math.min(at, dur)} onChange={(e) => setAt(Number(e.target.value))} className="absolute inset-0 w-full cursor-pointer opacity-0" />
          <div className="pointer-events-none absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow" style={{ left: `${(Math.min(at, dur) / dur) * 100}%` }} />
        </div>
        <div className="flex justify-between text-xs text-muted">
          <span>{at.toFixed(1)} с</span>
          {meta.banner && (
            <button className="text-fuchsia-300 hover:underline" onClick={() => setAt(+(meta.banner![0] + Math.min(1.2, meta.banner![1] / 2)).toFixed(1))}>
              к баннеру
            </button>
          )}
          <span>{dur.toFixed(1)} с</span>
        </div>
      </div>
      {err && img && <ErrorBox error={err} />}
      {meta.notes.map((n) => (
        <div key={n} className="rounded-xl bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          {n}
        </div>
      ))}
    </div>
  );
}

// ---------- страница ----------

const TABS: [Tab, string, ReactNode][] = [
  ["style", "Стиль текста", <Palette className="h-4 w-4" />],
  ["layout", "Раскладка", <Clapperboard className="h-4 w-4" />],
  ["banner", "Баннер", <Megaphone className="h-4 w-4" />],
  ["text", "Хук и субтитры", <Type className="h-4 w-4" />],
];

export function StudioPage({ streamerId, onBack }: { streamerId: number; onBack: () => void }) {
  const st = useStreamer(streamerId);
  const clips = useClipsLive(streamerId);
  const update = useUpdateStreamer(streamerId);
  const caps = useCaps();
  const { renderAll } = useRenderActions();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>("style");
  const [es, setEs] = useState<EditSettings | null>(null);
  const [editing, setEditing] = useState<Style | null>(null);
  const [clipId, setClipId] = useState<number | null>(null);
  const saveTimer = useRef<number | null>(null);
  const pending = useRef<Partial<EditSettings>>({});

  useEffect(() => {
    if (st.data && !es) setEs(st.data.streamer.edit_settings);
  }, [st.data, es]);
  useEffect(() => {
    if (!clipId && clips.data?.length) setClipId(clips.data[0].id);
  }, [clips.data, clipId]);

  const set = (p: Partial<EditSettings>) => {
    setEs((x) => (x ? { ...x, ...p } : x));
    pending.current = { ...pending.current, ...p };
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      const body = pending.current;
      pending.current = {};
      update.mutate({ edit_settings: body }, { onError: (e) => toast({ kind: "error", title: "Настройки не сохранены", text: errText(e) }) });
    }, 500);
  };

  if (st.isLoading || !es) return <Spinner className="mx-auto mt-20 h-8 w-8" />;
  if (st.error) return <ErrorBox error={st.error} />;
  const s = st.data!.streamer;
  const count = clips.data?.filter((c) => c.status !== "published" && c.status !== "pending_publish").length ?? 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <button onClick={onBack} className="rounded-lg p-2 text-muted hover:bg-panel-2 hover:text-white" title="К стримеру">
          <ArrowLeft className="h-5 w-5" />
        </button>
        <div className="flex-1">
          <h1 className="flex items-center gap-2 text-2xl font-semibold">
            <Sparkles className="h-6 w-6 text-accent-2" /> Студия оформления
          </h1>
          <p className="text-sm text-muted">{s.display_name}: как будут выглядеть все ролики. Изменения сохраняются сами.</p>
        </div>
        {caps.data && !caps.data.ffmpeg && <Badge tone="red">ffmpeg не найден</Badge>}
        <Button
          variant="primary"
          loading={renderAll.isPending}
          disabled={!count}
          onClick={() =>
            renderAll.mutate(streamerId, {
              onSuccess: (r) => toast({ kind: "success", title: `В очереди монтажа: ${r.queued}`, text: "Прогресс виден на карточках роликов." }),
            })
          }
        >
          <Upload className="h-4 w-4 rotate-90" /> Применить к роликам ({count})
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <Card className="space-y-5">
          <div className="flex gap-1 overflow-x-auto rounded-xl bg-bg p-1">
            {TABS.map(([k, l, icon]) => (
              <button key={k} onClick={() => setTab(k)} className={cn("flex flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-lg px-3 py-2 text-sm", tab === k ? "bg-panel-2 text-white ring-1 ring-line" : "text-muted hover:text-white")}>
                {icon}
                {l}
              </button>
            ))}
          </div>
          {tab === "style" && <StyleTab es={es} set={set} onEdit={setEditing} />}
          {tab === "layout" && <LayoutTab es={es} set={set} streamerId={streamerId} clipId={clipId} />}
          {tab === "banner" && <BannerTab es={es} set={set} />}
          {tab === "text" && <TextTab es={es} set={set} whisper={caps.data?.whisper} />}
        </Card>
        <div className="lg:sticky lg:top-0 lg:self-start">
          <Preview streamerId={streamerId} es={es} styleOverride={null} clipId={clipId} setClipId={setClipId} />
        </div>
      </div>

      {editing && (
        <StyleEditor
          initial={editing}
          onClose={() => setEditing(null)}
          onSaved={(saved) => {
            set({ style_id: saved.id });
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}
