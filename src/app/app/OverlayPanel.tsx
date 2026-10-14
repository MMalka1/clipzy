"use client";

import {
  memo,
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type KeyboardEvent as ReactKeyboardEvent,
  type SetStateAction,
} from "react";
import { ArrowRight, Copy, LocateFixed, Smile, Trash2, Type } from "lucide-react";
import ColorSwatches from "@/components/ColorSwatches";
import { ACCENTS, formatTime } from "@/lib/captions";
import type { Overlay } from "@/lib/engine";
import { useLocale } from "@/i18n/client";
import captions, { localizeColors } from "@/i18n/dict/captions";
import overlaysDict from "@/i18n/dict/overlays";
import {
  MAX_OVERLAYS,
  MAX_OVERLAY_TEXT,
  ROTATE_MAX,
  SCALE_MAX,
  SCALE_MIN,
  overlayColor,
  overlayName,
  overlayVars,
  overlayVisible,
} from "./OverlayLayer";

type Range = { start: number; end: number };
type OverlaysDict = (typeof overlaysDict)["ru"];

/** Популярные эмодзи для рилсов: реакции, «смотри сюда», итог */
export const OVERLAY_EMOJI = [
  "🔥", "😂", "😱", "🤯", "😍", "🥹", "👀", "👇",
  "👉", "✅", "❌", "💯", "💰", "🚀", "⚡", "❤️",
  "👍", "👏", "🙏", "🤔", "😎", "🎯", "💡", "⭐",
];
const STYLES = ["plate", "sticker", "outline", "marker"] as const;
/** Столько секунды готового рилса новая надпись на экране */
const NEW_LEN = 2.5;
const MIN_LEN = 0.1;

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
const r2 = (t: number) => Math.round(t * 100) / 100;
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
/** Время с десятыми — округлённое: 27.9 в двоичной записи чуть меньше, и formatTime показал бы «0:27.8» */
const ft = (t: number) => formatTime(Math.round(t * 10) / 10 + 1e-6, true);

/** «1:02.5», «62.5» или «62,5» → секунды; не разобрали — null */
function parseTime(s: string): number | null {
  const m = s.trim().replace(",", ".").match(/^(?:(\d+):)?(\d+(?:\.\d*)?)$/);
  if (!m) return null;
  const v = (m[1] ? Number(m[1]) * 60 : 0) + Number(m[2]);
  return Number.isFinite(v) ? v : null;
}

/** Сколько секунд из [a, b] останется в рилсе */
function keptBetween(a: number, b: number, intervals: Range[]) {
  return intervals.reduce((acc, r) => acc + Math.max(0, Math.min(b, r.end) - Math.max(a, r.start)), 0);
}

/** Момент исходника, где пройдёт d секунд рилса от t (вырезанное не считается); не хватило — конец последнего куска */
function advance(t: number, d: number, intervals: Range[]) {
  for (const r of intervals) {
    if (r.end <= t) continue;
    const a = Math.max(r.start, t);
    if (r.end - a >= d) return a + d;
    d -= r.end - a;
  }
  return intervals.length ? intervals[intervals.length - 1].end : t + d;
}

/** То же назад: момент, за d секунд рилса до t */
function retreat(t: number, d: number, intervals: Range[]) {
  for (let i = intervals.length - 1; i >= 0; i--) {
    const r = intervals[i];
    if (r.start >= t) continue;
    const b = Math.min(r.end, t);
    if (b - r.start >= d) return b - d;
    d -= b - r.start;
  }
  return intervals.length ? intervals[0].start : Math.max(0, t - d);
}

/** Первый момент, когда надпись видна в рилсе (null — её время целиком вырезано) */
function firstVisible(o: Overlay, intervals: Range[]) {
  for (const r of intervals) {
    if (r.end > o.start && r.start < o.end) return Math.max(r.start, o.start);
  }
  return null;
}

const newId = () => `ov${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/* ——— Надписи проекта в браузере ——— */

const STORE = "clipzy:overlays:v1:";

/** Сохранённое могли испортить руками или старой версией сайта — берём только целые надписи, в допустимых пределах */
function sanitize(v: unknown): Overlay | null {
  const o = v as Partial<Overlay> | null;
  if (!o || typeof o !== "object" || typeof o.id !== "string" || !o.id || o.id.length > 40) return null;
  if (o.kind !== "text" && o.kind !== "emoji" && o.kind !== "arrow") return null;
  if (typeof o.text !== "string" || ![o.x, o.y, o.scale, o.rotate, o.start, o.end].every(isNum)) return null;
  if (o.start! < 0 || o.end! - o.start! < MIN_LEN / 2) return null;
  const color = typeof o.color === "string" && /^#[0-9a-fA-F]{6}$/.test(o.color) ? o.color.toUpperCase() : null;
  return {
    id: o.id,
    kind: o.kind,
    text: o.text.slice(0, MAX_OVERLAY_TEXT),
    x: clamp(o.x!, 0, 1),
    y: clamp(o.y!, 0, 1),
    scale: clamp(o.scale!, SCALE_MIN, SCALE_MAX),
    rotate: clamp(o.rotate!, -ROTATE_MAX, ROTATE_MAX),
    start: o.start!,
    end: o.end!,
    style: STYLES.includes(o.style as Overlay["style"]) ? (o.style as Overlay["style"]) : "plate",
    color,
  };
}

function loadOverlays(job: string): Overlay[] {
  try {
    const raw = localStorage.getItem(`${STORE}${job}`);
    if (!raw) return [];
    const data = JSON.parse(raw) as { list?: unknown } | null;
    if (!Array.isArray(data?.list)) return [];
    return data.list
      .map(sanitize)
      .filter((o): o is Overlay => o != null)
      .slice(0, MAX_OVERLAYS);
  } catch {
    return [];
  }
}

function saveOverlays(job: string, list: Overlay[]) {
  try {
    if (list.length) localStorage.setItem(`${STORE}${job}`, JSON.stringify({ at: Date.now(), list }));
    else localStorage.removeItem(`${STORE}${job}`);
  } catch {
    // Хранилище недоступно (приватный режим, нет места) — надписи живут до перезагрузки страницы
  }
}

/**
 * Надписи из сохранённого проекта (src/lib/project-save.ts) — туда, откуда их берёт useOverlays: редактор зовёт это
 * перед тем, как открыть проект, и хук при открытии подхватит их сам. Возвращает очищенный список — для случая,
 * когда открывают тот же проект заново (хук тогда не перечитывает браузер)
 */
export function primeOverlays(job: string, list: unknown[]): Overlay[] {
  const clean = list
    .map(sanitize)
    .filter((o): o is Overlay => o != null)
    .slice(0, MAX_OVERLAYS);
  saveOverlays(job, clean);
  return clean;
}

/**
 * Надписи проекта для редактора. Сами надписи — в состоянии Editor (overlays): их читают превью и экспорт.
 * Хук держит выбранную надпись (общую для кадра и панели), сохраняет надписи в браузере по проекту,
 * удаляет выбранную по Delete (когда человек не печатает) и помнит последнюю удалённую — её можно вернуть.
 */
export function useOverlays(
  jobId: string | null,
  overlays: Overlay[],
  setOverlays: Dispatch<SetStateAction<Overlay[]>>,
) {
  const [selected, setSelected] = useState<string | null>(null);
  const [removed, setRemoved] = useState<{ o: Overlay; i: number } | null>(null);
  const [loaded, setLoaded] = useState<string | null>(null);
  // Открыли другой проект — сразу его надписи из браузера (прямо в этом же рендере: чужие не мелькнут на превью)
  if (jobId !== loaded) {
    setLoaded(jobId);
    setSelected(null);
    setRemoved(null);
    setOverlays(jobId ? loadOverlays(jobId) : []);
  }

  useEffect(() => {
    if (jobId && loaded === jobId) saveOverlays(jobId, overlays);
  }, [jobId, loaded, overlays]);

  // Список «прямо сейчас» — для удаления и копии без побочных эффектов внутри setState
  const now = useRef(overlays);
  useLayoutEffect(() => {
    now.current = overlays;
  }, [overlays]);

  const update = useCallback(
    (id: string, patch: Partial<Overlay>) =>
      setOverlays((list) =>
        list.map((o) => {
          if (o.id !== id) return o;
          const next = { ...o, ...patch };
          return {
            ...next,
            text: next.text.slice(0, MAX_OVERLAY_TEXT),
            x: clamp(next.x, 0, 1),
            y: clamp(next.y, 0, 1),
            scale: clamp(next.scale, SCALE_MIN, SCALE_MAX),
            rotate: clamp(next.rotate, -ROTATE_MAX, ROTATE_MAX),
            start: Math.max(0, next.start),
          };
        }),
      ),
    [setOverlays],
  );

  const add = useCallback(
    (o: Overlay) => {
      if (now.current.length >= MAX_OVERLAYS) return false;
      now.current = [...now.current, o];
      setOverlays((list) => (list.length >= MAX_OVERLAYS ? list : [...list, o]));
      setSelected(o.id);
      return true;
    },
    [setOverlays],
  );

  const remove = useCallback(
    (id: string) => {
      const i = now.current.findIndex((o) => o.id === id);
      if (i < 0) return;
      setRemoved({ o: now.current[i], i });
      now.current = now.current.filter((o) => o.id !== id);
      setOverlays((list) => list.filter((o) => o.id !== id));
      setSelected((s) => (s === id ? null : s));
    },
    [setOverlays],
  );

  /** Копия — чуть ниже оригинала (или выше, если внизу нет места), с тем же временем */
  const duplicate = useCallback(
    (id: string) => {
      const o = now.current.find((x) => x.id === id);
      if (!o) return;
      add({ ...o, id: newId(), y: o.y + 0.07 <= 0.97 ? o.y + 0.07 : Math.max(0, o.y - 0.07) });
    },
    [add],
  );

  const undoRemove = useCallback(() => {
    if (!removed) return;
    const { o, i } = removed;
    setOverlays((list) =>
      list.length >= MAX_OVERLAYS || list.some((x) => x.id === o.id) ? list : [...list.slice(0, i), o, ...list.slice(i)],
    );
    setSelected(o.id);
    setRemoved(null);
  }, [removed, setOverlays]);

  // Предложение вернуть удалённую надпись само гаснет
  useEffect(() => {
    if (!removed) return;
    const id = setTimeout(() => setRemoved(null), 6000);
    return () => clearTimeout(id);
  }, [removed]);

  const sel = selected != null && overlays.some((o) => o.id === selected) ? selected : null;

  // Delete (и Backspace — так эта клавиша называется на Mac) удаляет выбранную надпись, пока человек не печатает.
  // Открыто окно поверх редактора — клавиши его
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (!sel || e.defaultPrevented || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key !== "Delete" && e.key !== "Backspace") return;
    const el = e.target instanceof HTMLElement ? e.target : null;
    if (el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))) return;
    if (document.querySelector('[aria-modal="true"]')) return;
    e.preventDefault();
    remove(sel);
  });
  useEffect(() => {
    if (!jobId) return;
    const h = (e: KeyboardEvent) => onKey(e);
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [jobId]);

  return {
    selected: sel,
    select: setSelected as (id: string | null) => void,
    add,
    update,
    remove,
    duplicate,
    removed: removed?.o ?? null,
    undoRemove,
  };
}

/** Подпись вкладки: «Надписи · 3» */
export function OverlayTabLabel({ count }: { count: number }) {
  return <>{overlaysDict[useLocale()].tab(count)}</>;
}

/* ——— Вкладка «Надписи» ——— */

type PanelProps = {
  overlays: Overlay[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  onAdd: (o: Overlay) => boolean;
  onChange: (id: string, patch: Partial<Overlay>) => void;
  onRemove: (id: string) => void;
  onDuplicate: (id: string) => void;
  /** Границы текущего клипа (время исходника) */
  rangeStart: number;
  rangeEnd: number;
  /** Куски клипа, которые останутся в рилсе */
  intervals: Range[];
  /** Длина всего видео */
  duration: number;
  /** Время под курсором прямо из плеера — панель не перерисовывается на каждом кадре превью */
  now: () => number;
  onSeek: (t: number, pause?: boolean) => void;
  /** Акцент субтитров: им красятся надписи без своего цвета */
  accent: string | null;
};

/**
 * Надписи поверх кадра: добавить текст («ЧАСТЬ 2»), эмодзи или стрелку там, где курсор, на 2,5 секунды рилса;
 * список надписей клипа и правка выбранной — текст, вид, цвет, время, размер и поворот.
 */
function OverlayPanel({
  overlays,
  selected,
  onSelect,
  onAdd,
  onChange,
  onRemove,
  onDuplicate,
  rangeStart,
  rangeEnd,
  intervals,
  duration,
  now,
  onSeek,
  accent,
}: PanelProps) {
  const t = overlaysDict[useLocale()];
  const [picker, setPicker] = useState(false);
  const pickerId = useId();
  // Новый текст — сразу в поле ввода с выделенным словом: печатай своё
  const textFocusRef = useRef<string | null>(null);
  const full = overlays.length >= MAX_OVERLAYS;
  const inClip = overlays
    .filter((o) => o.end > rangeStart && o.start < rangeEnd)
    .sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  const elsewhere = overlays.length - inClip.length;

  /** Новая надпись там, где курсор (или в ближайшем оставленном куске), на NEW_LEN секунд рилса */
  function create(kind: Overlay["kind"], text: string, x: number, y: number) {
    const at = clamp(now(), rangeStart, rangeEnd);
    let start = at;
    if (!intervals.some((r) => at >= r.start && at < r.end)) {
      start = (intervals.find((r) => r.start > at) ?? intervals[0])?.start ?? at;
    }
    let end = advance(start, NEW_LEN, intervals);
    if (keptBetween(start, end, intervals) < NEW_LEN - 0.01) start = retreat(end, NEW_LEN, intervals);
    if (end - start < MIN_LEN) end = start + NEW_LEN;
    // Не кладём ровно поверх надписи, которая видна в то же время
    const busy = overlays.filter((o) => o.end > start && o.start < end);
    for (let i = 0; i < 5 && busy.some((o) => Math.abs(o.x - x) < 0.02 && Math.abs(o.y - y) < 0.02); i++) y += 0.07;
    const o: Overlay = {
      id: newId(),
      kind,
      text,
      x,
      y: clamp(y, 0, 1),
      scale: 1,
      rotate: 0,
      start: r2(start),
      end: r2(end),
      style: "plate",
      color: null,
    };
    if (!onAdd(o)) return null;
    // Курсор в вырезанном куске — показываем, где надпись появилась
    if (start !== at) onSeek(start + 0.02, true);
    return o;
  }

  function addText(text?: string) {
    // Ниже полосы хука (он сверху первые секунды клипа), но выше лица и субтитров
    const o = create("text", text ?? t.newText, 0.5, 0.28);
    if (o && !text) textFocusRef.current = o.id;
  }

  /** Выбрали в списке: курсор не на надписи — встаём на её начало, чтобы она была на кадре */
  function pick(o: Overlay) {
    if (selected === o.id) {
      onSelect(null);
      return;
    }
    onSelect(o.id);
    if (!overlayVisible(o, now(), intervals)) {
      const at = firstVisible(o, intervals);
      if (at != null) onSeek(Math.min(at + 0.05, (at + o.end) / 2), true);
    }
  }

  const btn =
    "flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-line-strong text-[13px] transition-colors hover:bg-raised disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent";

  return (
    <div>
      <div className="border-b border-line p-3">
        <div role="group" aria-label={t.add} className="grid grid-cols-3 gap-1.5">
          <button type="button" onClick={() => addText()} disabled={full} title={full ? t.limit : t.addHint} className={btn}>
            <Type className="h-4 w-4" aria-hidden="true" />
            {t.addText}
          </button>
          <button
            type="button"
            onClick={() => setPicker((p) => !p)}
            disabled={full}
            title={full ? t.limit : t.addHint}
            aria-expanded={picker && !full}
            aria-controls={pickerId}
            className={`${btn} ${picker && !full ? "border-signal/70 bg-raised" : ""}`}
          >
            <Smile className="h-4 w-4" aria-hidden="true" />
            {t.addEmoji}
          </button>
          <button
            type="button"
            onClick={() => create("arrow", "→", 0.45, 0.4)}
            disabled={full}
            title={full ? t.limit : t.addHint}
            className={btn}
          >
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
            {t.addArrow}
          </button>
        </div>
        {picker && !full && (
          <EmojiGrid
            id={pickerId}
            label={t.pickEmoji}
            value={null}
            onPick={(e) => {
              setPicker(false);
              create("emoji", e, 0.72, 0.4);
            }}
          />
        )}
        <div role="group" aria-label={t.quick} className="mt-2.5 flex flex-wrap items-center gap-1.5">
          <span className="font-mono text-[10px] uppercase tracking-wider text-faint">{t.quick}</span>
          {t.presets.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => addText(p)}
              disabled={full}
              className="h-7 cursor-pointer rounded-md border border-line px-2 text-[12px] font-semibold text-dim transition-colors hover:border-line-strong hover:text-fg disabled:cursor-not-allowed disabled:opacity-40"
            >
              {p}
            </button>
          ))}
        </div>
        <p className={`mt-2 text-[11px] leading-relaxed ${full ? "text-signal" : "text-faint"}`}>{full ? t.limit : t.addHint}</p>
      </div>

      {overlays.length === 0 ? (
        <p className="px-4 py-6 text-sm leading-relaxed text-dim">{t.empty}</p>
      ) : (
        <>
          {inClip.length === 0 && <p className="px-4 py-5 text-sm text-dim">{t.emptyClip}</p>}
          <ul aria-label={t.title}>
            {inClip.map((o) => {
              const on = o.id === selected;
              const name = overlayName(o, t);
              const gone = keptBetween(o.start, o.end, intervals) < 0.05;
              return (
                <li key={o.id} className="border-b border-line">
                  <div className={`group relative flex items-center transition-colors ${on ? "bg-panel" : "hover:bg-panel/60"}`}>
                    {on && <span className="absolute inset-y-0 left-0 w-0.5 bg-signal" aria-hidden="true" />}
                    <button
                      type="button"
                      onClick={() => pick(o)}
                      aria-expanded={on}
                      aria-label={t.selectAria(name, ft(o.start), ft(o.end))}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 py-3 pl-4 text-left"
                    >
                      <KindIcon o={o} accent={accent} />
                      <span className={`min-w-0 flex-1 truncate text-[14px] ${on ? "text-fg" : "text-dim"} ${gone ? "line-through" : ""}`}>
                        {o.kind === "text" ? name : t.kinds[o.kind]}
                      </span>
                      <span className="shrink-0 font-mono text-[11px] tabular-nums text-faint">
                        {ft(o.start)}–{ft(o.end)}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemove(o.id)}
                      aria-label={t.removeAria(name)}
                      title={t.remove}
                      className="mx-2 flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-faint opacity-60 transition hover:bg-raised hover:text-rec focus-visible:opacity-100 group-hover:opacity-100"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                  {on && (
                    <OverlayCard
                      o={o}
                      t={t}
                      gone={gone}
                      full={full}
                      duration={duration}
                      intervals={intervals}
                      textFocusRef={textFocusRef}
                      now={now}
                      onChange={onChange}
                      onRemove={onRemove}
                      onDuplicate={onDuplicate}
                      onSeek={onSeek}
                      accent={accent}
                    />
                  )}
                </li>
              );
            })}
          </ul>
          {elsewhere > 0 && <p className="px-4 pt-3 text-[12px] text-faint">{t.elsewhere(elsewhere)}</p>}
          <p className="px-4 py-3 text-[11px] leading-relaxed text-faint">{t.howTo}</p>
        </>
      )}
    </div>
  );
}

export default memo(OverlayPanel);

/** Значок вида надписи в списке: сам эмодзи, стрелка цвета надписи, «Т» для текста */
function KindIcon({ o, accent }: { o: Overlay; accent: string | null }) {
  const box = "flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-line bg-raised";
  if (o.kind === "emoji") {
    return (
      <span className={`${box} text-[16px] leading-none`} aria-hidden="true">
        {o.text}
      </span>
    );
  }
  if (o.kind === "arrow") {
    return (
      <span className={box} aria-hidden="true">
        <ArrowRight className="h-4 w-4" style={{ color: overlayColor(o.color, accent) }} />
      </span>
    );
  }
  return (
    <span className={box} aria-hidden="true">
      <Type className="h-3.5 w-3.5 text-dim" />
    </span>
  );
}

function EmojiGrid({
  id,
  label,
  value,
  onPick,
}: {
  id?: string;
  label: string;
  value: string | null;
  onPick: (e: string) => void;
}) {
  return (
    <div id={id} role="group" aria-label={label} className="mt-2 grid grid-cols-8 gap-1 rounded-md border border-line bg-ink/40 p-1.5">
      {OVERLAY_EMOJI.map((e) => (
        <button
          key={e}
          type="button"
          onClick={() => onPick(e)}
          aria-label={e}
          aria-pressed={value === e}
          className={`flex aspect-square cursor-pointer items-center justify-center rounded text-[18px] leading-none transition-colors hover:bg-raised ${
            value === e ? "bg-raised ring-1 ring-signal" : ""
          }`}
        >
          {e}
        </button>
      ))}
    </div>
  );
}

/** Правка выбранной надписи: содержимое, вид, цвет, время, размер и поворот */
function OverlayCard({
  o,
  t,
  gone,
  full,
  duration,
  intervals,
  textFocusRef,
  now,
  onChange,
  onRemove,
  onDuplicate,
  onSeek,
  accent,
}: {
  o: Overlay;
  t: OverlaysDict;
  /** Время надписи целиком вырезано */
  gone: boolean;
  full: boolean;
  duration: number;
  intervals: Range[];
  textFocusRef: React.RefObject<string | null>;
  now: () => number;
  onChange: (id: string, patch: Partial<Overlay>) => void;
  onRemove: (id: string) => void;
  onDuplicate: (id: string) => void;
  onSeek: (t: number, pause?: boolean) => void;
  accent: string | null;
}) {
  const c = captions[useLocale()];
  const textId = useId();
  const [note, setNote] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const total = duration > 0 ? duration : Infinity;

  /** Короткая подсказка под временем (и для экранного диктора) — сама гаснет */
  function say(text: string) {
    setNote(text);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setNote(null), 3200);
  }

  function setStart(v: number) {
    v = r2(clamp(v, 0, total));
    if (v > o.end - MIN_LEN) return say(t.startAfterEnd);
    onChange(o.id, { start: v });
  }

  function setEnd(v: number) {
    v = r2(clamp(v, 0, total));
    if (v < o.start + MIN_LEN) return say(t.endBeforeStart);
    onChange(o.id, { end: v });
  }

  /** «с текущего места»: курсор позже конца — надпись переезжает туда целиком, с той же длиной */
  function fromHere() {
    const at = r2(now());
    if (at <= o.end - MIN_LEN) return onChange(o.id, { start: at });
    const end = r2(Math.min(total, at + (o.end - o.start)));
    if (end - at < MIN_LEN) return say(t.startAfterEnd);
    onChange(o.id, { start: at, end });
  }

  function toHere() {
    const at = r2(now());
    if (at < o.start + MIN_LEN) return say(t.endBeforeStart);
    onChange(o.id, { end: at });
  }

  const first = firstVisible(o, intervals);
  const small =
    "h-7 cursor-pointer whitespace-nowrap rounded-md border border-line-strong px-2 text-[12px] text-dim transition-colors hover:bg-raised hover:text-fg";

  return (
    <div className="space-y-4 bg-panel px-4 pb-4 pt-1">
      {o.kind === "text" && (
        <div>
          <label htmlFor={textId} className="mb-1.5 flex justify-between text-[13px] text-dim">
            {t.textLabel}
            <span className="font-mono text-[11px] tabular-nums text-faint">{t.textHint(o.text.length)}</span>
          </label>
          <input
            id={textId}
            ref={(el) => {
              if (el && textFocusRef.current === o.id) {
                textFocusRef.current = null;
                el.focus();
                el.select();
              }
            }}
            value={o.text}
            maxLength={MAX_OVERLAY_TEXT}
            onChange={(e) => onChange(o.id, { text: e.target.value })}
            // Пустую надпись движку не отправляем — вернём слово по умолчанию
            onBlur={() => !o.text.trim() && onChange(o.id, { text: t.newText })}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
            className="h-9 w-full rounded-md border border-line-strong bg-ink px-2.5 text-[14px] outline-none focus:border-dim"
          />
        </div>
      )}

      {o.kind === "emoji" && (
        <EmojiGrid label={t.emojiLabel} value={o.text} onPick={(e) => onChange(o.id, { text: e })} />
      )}

      {o.kind === "text" && (
        <div>
          <p className="mb-1.5 text-[13px] text-dim">{t.style}</p>
          <div role="radiogroup" aria-label={t.style} className="grid grid-cols-4 gap-1.5">
            {STYLES.map((st) => {
              const on = o.style === st;
              return (
                <button
                  key={st}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => onChange(o.id, { style: st })}
                  className={`frame-bg flex h-[56px] cursor-pointer flex-col items-center justify-center gap-1.5 overflow-hidden rounded-md border transition-colors ${
                    on ? "border-signal" : "border-line hover:border-line-strong"
                  }`}
                >
                  <span className={`ovl-text ovl-${st}`} style={overlayVars(overlayColor(o.color, accent), 13)} aria-hidden="true">
                    <span className="ovl-line">Aa</span>
                  </span>
                  <span className={`text-[10px] ${on ? "text-fg" : "text-dim"}`}>{t.styles[st]}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {o.kind !== "emoji" && (
        <div>
          <p className="mb-2 text-[13px] text-dim">{t.color}</p>
          <ColorSwatches
            label={t.colorLabel}
            // Без своего цвета надпись берёт акцент субтитров (а без него — жёлтый), как в движке
            options={localizeColors(ACCENTS, c.accents).map((x) => (x.value ? x : { ...x, name: t.colorAuto }))}
            value={o.color}
            onChange={(v) => onChange(o.id, { color: v })}
            size="sm"
          />
        </div>
      )}

      <div className="space-y-1.5">
        <TimeRow label={t.start} value={o.start} hint={t.timeHint} onCommit={setStart}>
          <button type="button" onClick={fromHere} title={t.fromHereHint} className={`${small} min-w-0 flex-1 overflow-hidden text-ellipsis`}>
            {t.fromHere}
          </button>
        </TimeRow>
        <TimeRow label={t.end} value={o.end} hint={t.timeHint} onCommit={setEnd}>
          <button type="button" onClick={toHere} title={t.toHereHint} className={`${small} min-w-0 flex-1 overflow-hidden text-ellipsis`}>
            {t.toHere}
          </button>
        </TimeRow>
        <p role="status" className={`min-h-4 text-[11px] leading-relaxed ${note || gone ? "text-signal" : "text-faint"}`}>
          {note ?? (gone ? t.cutAway : "")}
        </p>
      </div>

      <div className="space-y-3">
        <Slider
          label={t.size}
          value={Math.round(o.scale * 100)}
          min={SCALE_MIN * 100}
          max={SCALE_MAX * 100}
          step={5}
          unit="%"
          onChange={(v) => onChange(o.id, { scale: v / 100 })}
        />
        <Slider
          label={t.rotate}
          value={Math.round(o.rotate)}
          min={-ROTATE_MAX}
          max={ROTATE_MAX}
          step={1}
          unit="°"
          onChange={(v) => onChange(o.id, { rotate: v })}
        />
      </div>

      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={() => first != null && onSeek(Math.min(first + 0.05, (first + o.end) / 2), true)}
          disabled={first == null}
          title={t.jumpHint}
          className={`${small} flex items-center gap-1.5 disabled:cursor-not-allowed disabled:opacity-40`}
        >
          <LocateFixed className="h-3.5 w-3.5" aria-hidden="true" />
          {t.jump}
        </button>
        <button
          type="button"
          onClick={() => onDuplicate(o.id)}
          disabled={full}
          title={full ? t.limit : t.duplicate}
          className={`${small} flex items-center gap-1.5 disabled:cursor-not-allowed disabled:opacity-40`}
        >
          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
          {t.duplicate}
        </button>
        <button
          type="button"
          onClick={() => onRemove(o.id)}
          className={`${small} ml-auto flex items-center gap-1.5 hover:text-rec`}
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          {t.remove}
        </button>
      </div>
    </div>
  );
}

/** Время исходника: поле «м:сс.д» (Enter или уход из поля — принять, Esc — отменить, ↑/↓ — по 0,1 с) и кнопка рядом */
function TimeRow({
  label,
  value,
  hint,
  onCommit,
  children,
}: {
  label: string;
  value: number;
  hint: string;
  onCommit: (v: number) => void;
  children: React.ReactNode;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const id = useId();

  function commit() {
    if (draft == null) return;
    const v = parseTime(draft);
    setDraft(null);
    if (v != null) onCommit(v);
  }

  function onKey(e: ReactKeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") commit();
    else if (e.key === "Escape") setDraft(null);
    else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      setDraft(null);
      onCommit(value + (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 1 : 0.1));
    }
  }

  return (
    <div className="flex items-center gap-2">
      <label htmlFor={id} className="w-[52px] shrink-0 text-[13px] text-dim">
        {label}
      </label>
      <input
        id={id}
        value={draft ?? ft(value)}
        inputMode="decimal"
        spellCheck={false}
        title={hint}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={onKey}
        className="h-7 w-[76px] rounded-md border border-line-strong bg-ink px-2 font-mono text-[12px] tabular-nums outline-none focus:border-dim"
      />
      {children}
    </div>
  );
}

function Slider({
  label,
  value,
  min,
  max,
  step,
  unit,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit: string;
  onChange: (v: number) => void;
}) {
  return (
    <label className="block">
      <span className="flex justify-between text-[13px]">
        <span className="text-dim">{label}</span>
        <span className="font-mono text-xs tabular-nums text-fg">
          {value}
          {unit}
        </span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(+e.target.value)}
        className="mt-1.5 w-full cursor-pointer accent-[#ffd60a]"
      />
    </label>
  );
}
