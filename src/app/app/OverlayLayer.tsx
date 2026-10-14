"use client";

import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { inkFor } from "@/lib/captions";
import type { Overlay } from "@/lib/engine";
import { useLocale } from "@/i18n/client";
import overlaysDict from "@/i18n/dict/overlays";
import "./overlays.css";

type Range = { start: number; end: number };
type OverlaysDict = (typeof overlaysDict)["ru"];

/**
 * Как выглядит надпись при scale 1 — те же числа, что в overlays_render.py движка: пиксели кадра с короткой
 * стороной 1080, поэтому в 9:16, 1:1 и 16:9 надпись одного размера. Центр — в (x, y) готового кадра, поворот —
 * по часовой стрелке вокруг центра, как CSS rotate(). Текст — Onest 800 (стикер — Unbounded 800, кегль ×0.9),
 * 64 px, шаг строк 1.18, перенос по словам после 13 кеглей; эмодзи — 150 px; стрелка «от руки» — 300 px в длину.
 * color = null — акцент субтитров клипа, а без него фирменный жёлтый.
 */
export const OVERLAY_LOOK = {
  textPx: 64,
  wrapEm: 13,
  line: 1.18,
  emojiPx: 150,
  arrowLen: 300,
  color: "#FFD60A",
} as const;

/** Столько надписей принимает движок — больше в проект и не добавить */
export const MAX_OVERLAYS = 20;
export const MAX_OVERLAY_TEXT = 60;
export const SCALE_MIN = 0.3;
export const SCALE_MAX = 3;
export const ROTATE_MAX = 45;

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
const r4 = (v: number) => Math.round(v * 10000) / 10000;

/** Видна ли надпись в момент t исходника: время внутри неё и этот кусок не вырезан — как решает движок */
export function overlayVisible(o: Pick<Overlay, "start" | "end">, t: number, intervals: Range[]) {
  return t >= o.start && t <= o.end && intervals.some((r) => t >= r.start && t <= r.end);
}

/** Как назвать надпись в списке и подсказках */
export function overlayName(o: Overlay, t: OverlaysDict) {
  if (o.kind === "arrow") return t.arrowName;
  return o.text.trim() || t.newText;
}

/** Цвет надписи: свой, иначе акцент субтитров, иначе жёлтый — как color_of в движке */
export const overlayColor = (color: string | null, accent: string | null) => color ?? accent ?? OVERLAY_LOOK.color;

/** Цвет и текст поверх него (тёмный или светлый — как ink_for) — для надписи и плиток вида в панели */
export function overlayVars(color: string, px: number): CSSProperties {
  return { "--p": `${px}px`, "--ovl-c": color, "--ovl-ink": inkFor(color) } as CSSProperties;
}

/* ——— Перенос строк — как _wrap в движке: жадно по словам, по ширине в шрифте надписи ——— */

let measureCtx: CanvasRenderingContext2D | null | undefined;
const wrapCache = new Map<string, string[]>();

/** Строки надписи. Своя разбивка, а не перенос браузера: плашка по самой длинной строке и маркер под каждой — как
 *  в рилсе. fonts — номер загрузки шрифтов: пока Onest/Unbounded не пришли, ширины чужие, потом пересчитаем */
function wrapLines(text: string, sticker: boolean, px: number, fonts: number) {
  const key = `${fonts}|${sticker ? 1 : 0}|${px}|${text}`;
  const hit = wrapCache.get(key);
  if (hit) return hit;
  if (measureCtx === undefined) measureCtx = document.createElement("canvas").getContext("2d");
  const ctx = measureCtx;
  const lines: string[] = [];
  if (!ctx) lines.push(...text.split("\n"));
  else {
    const family = getComputedStyle(document.documentElement).getPropertyValue(sticker ? "--font-unbounded" : "--font-onest");
    ctx.font = `800 ${sticker ? px * 0.9 : px}px ${family.trim() || "sans-serif"}`;
    const maxW = OVERLAY_LOOK.wrapEm * px;
    for (const para of text.split("\n")) {
      let cur = "";
      for (const w of para.split(/\s+/).filter(Boolean)) {
        const test = cur ? `${cur} ${w}` : w;
        if (cur && ctx.measureText(test).width > maxW) {
          lines.push(cur);
          cur = w;
        } else cur = test;
      }
      if (cur) lines.push(cur);
    }
  }
  if (wrapCache.size > 300) wrapCache.clear();
  wrapCache.set(key, lines);
  return lines;
}

/** Номер загрузки шрифтов: растёт, когда браузер догрузил шрифт, — тогда строки надписей разбиваются заново */
function useFontsVersion() {
  const [v, setV] = useState(0);
  useEffect(() => {
    const f = document.fonts;
    if (!f) return;
    let alive = true;
    const bump = () => alive && setV((x) => x + 1);
    f.ready.then(bump);
    f.addEventListener("loadingdone", bump);
    return () => {
      alive = false;
      f.removeEventListener("loadingdone", bump);
    };
  }, []);
  return v;
}

// Стрелка «от руки» (как _arrow в движке), центр — (0, 0): древко — дуга от хвоста к острию, наконечник — два
// штриха по касательной под ±30°. Коробка симметрична вокруг центра, как обрезает движок
const L = OVERLAY_LOOK.arrowLen;
const ARROW = (() => {
  const p0 = [-L / 2, 0.06 * L];
  const p1 = [-0.05 * L, -0.16 * L];
  const p2 = [L / 2, 0];
  const ang = Math.atan2(p2[1] - p1[1], p2[0] - p1[0]);
  const wing = (s: number) => {
    const a = ang + (s * Math.PI) / 6;
    return `${(p2[0] - 0.3 * L * Math.cos(a)).toFixed(2)} ${(p2[1] - 0.3 * L * Math.sin(a)).toFixed(2)}`;
  };
  const w = 0.06 * L;
  const rim = Math.max(2, 0.018 * L);
  const tip = `${p2[0]} ${p2[1]}`;
  return {
    d: `M ${p0[0]} ${p0[1]} Q ${p1[0]} ${p1[1]} ${tip} M ${wing(-1)} L ${tip} L ${wing(1)}`,
    w,
    rim,
    hx: Math.ceil(L / 2 + w / 2 + rim),
    hy: Math.ceil(0.3 * L * Math.sin(ang + Math.PI / 6) + w / 2 + rim),
  };
})();

/** Сама надпись в пикселях кадра (без положения, поворота и масштаба). accent — акцент субтитров клипа */
export function OverlayView({ o, accent, fonts = 0 }: { o: Overlay; accent: string | null; fonts?: number }) {
  const color = overlayColor(o.color, accent);
  if (o.kind === "emoji") {
    return (
      <span className="ovl-emoji" style={{ fontSize: OVERLAY_LOOK.emojiPx }}>
        {o.text.trim()}
      </span>
    );
  }
  if (o.kind === "arrow") {
    const { d, w, rim, hx, hy } = ARROW;
    return (
      <svg className="ovl-arrow" width={hx * 2} height={hy * 2} viewBox={`${-hx} ${-hy} ${hx * 2} ${hy * 2}`} aria-hidden="true">
        <g fill="none" strokeLinecap="round" strokeLinejoin="round">
          <path d={d} stroke="rgba(17, 17, 17, 0.82)" strokeWidth={w + 2 * rim} />
          <path d={d} stroke={color} strokeWidth={w} />
        </g>
      </svg>
    );
  }
  const px = OVERLAY_LOOK.textPx;
  const lines = wrapLines(o.text.trim(), o.style === "sticker", px, fonts);
  return (
    <span className={`ovl-text ovl-${o.style}`} style={overlayVars(color, px)}>
      {lines.map((line, i) => (
        <span key={i} className="ovl-line">
          {line}
        </span>
      ))}
    </span>
  );
}

type Mode = "move" | "scale" | "rotate";
/** Тянут надпись: что меняется и где была надпись в начале жеста */
type Live = { id: string; patch: Partial<Overlay>; guideX: boolean; guideY: boolean };

/**
 * Надписи поверх превью. Слой лежит над кадром целиком (родитель — коробка превью), сами надписи обрезаны краями
 * кадра, как в рилсе, а рамка выделения — нет: уголок и кружок поворота можно взять и у самого края.
 * Видны только надписи, чьё время сейчас идёт и не вырезано. Выбранную можно тянуть, растягивать за уголок
 * и поворачивать за кружок; с клавиатуры — стрелки, + / − и [ / ].
 */
export default function OverlayLayer({
  overlays,
  selected,
  onSelect,
  onChange,
  time,
  intervals,
  canvas,
  hidden = false,
  onGrab,
  removed,
  onUndo,
  accent,
}: {
  overlays: Overlay[];
  selected: string | null;
  /** fromPreview — выбрали на кадре (тогда редактор откроет вкладку «Надписи») */
  onSelect: (id: string | null, fromPreview?: boolean) => void;
  onChange: (id: string, patch: Partial<Overlay>) => void;
  /** Время исходника под курсором */
  time: number;
  /** Куски исходника, которые останутся в рилсе */
  intervals: Range[];
  /** Размер готового кадра в пикселях */
  canvas: { w: number; h: number };
  /** Надписи не показывать (оставлено для экранов поверх кадра) */
  hidden?: boolean;
  /** Взяли надпись — видео на паузу, чтобы она не исчезла из-под руки */
  onGrab?: () => void;
  /** Только что удалённая надпись — предложить вернуть */
  removed?: Overlay | null;
  onUndo?: () => void;
  /** Акцент субтитров: им красятся надписи без своего цвета */
  accent: string | null;
}) {
  const t = overlaysDict[useLocale()];
  const root = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [live, setLive] = useState<Live | null>(null);
  // Размер выбранной надписи в пикселях кадра (без scale) — по нему рамка выделения
  const [selEl, setSelEl] = useState<HTMLElement | null>(null);
  const [size, setSize] = useState<{ el: HTMLElement; w: number; h: number } | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const wantFocus = useRef(false);
  const stopGesture = useRef<(() => void) | null>(null);
  const fonts = useFontsVersion();

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setBox({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Текст правят, шрифт догрузился, сменили стиль — рамка следует за размером надписи
  useEffect(() => {
    if (!selEl) return;
    const ro = new ResizeObserver(() => setSize({ el: selEl, w: selEl.offsetWidth, h: selEl.offsetHeight }));
    ro.observe(selEl);
    return () => ro.disconnect();
  }, [selEl]);

  // Выбрали надпись на кадре — фокус на её рамку: дальше работают стрелки и Esc
  useEffect(() => {
    if (wantFocus.current && boxRef.current) {
      wantFocus.current = false;
      boxRef.current.focus({ preventScroll: true });
    }
  });

  // Ушли из редактора посреди жеста — слушатели окна не должны остаться
  useEffect(() => () => stopGesture.current?.(), []);

  // Клик по кадру мимо надписей снимает выделение (а сам клик, как и раньше, ставит видео на паузу или пускает)
  const deselect = useEffectEvent((e: PointerEvent) => {
    const el = e.target instanceof Element ? e.target : null;
    if (!el?.closest("[data-ovl]")) onSelect(null);
  });
  const hasSelection = selected != null;
  useEffect(() => {
    const host = root.current?.parentElement;
    if (!host || !hasSelection) return;
    const h = (e: PointerEvent) => deselect(e);
    host.addEventListener("pointerdown", h);
    return () => host.removeEventListener("pointerdown", h);
  }, [hasSelection]);

  const k = box.w > 0 ? box.w / canvas.w : 0; // пикселей экрана на пиксель кадра
  const view = (o: Overlay) => (live?.id === o.id ? { ...o, ...live.patch } : o);
  const shown = hidden || !k ? [] : overlays.filter((o) => o.id === live?.id || overlayVisible(o, time, intervals));
  const sel = shown.find((o) => o.id === selected);
  const cur = sel ? view(sel) : null;
  // Размер — именно этой надписи: пока новая выбранная не измерена, рамку не рисуем (а не рамку прошлой)
  const measured = size && size.el === selEl ? size : null;

  /** Жест мышью или пальцем: тянуть (move), размер за уголок (scale), поворот за кружок (rotate) */
  function begin(e: ReactPointerEvent<HTMLElement>, o: Overlay, mode: Mode) {
    if (e.button !== 0 || !root.current) return;
    e.preventDefault();
    e.stopPropagation();
    onGrab?.();
    if (selected !== o.id) onSelect(o.id, true);
    wantFocus.current = true;
    stopGesture.current?.();
    const rect = root.current.getBoundingClientRect();
    const pointer = e.pointerId;
    const sx = e.clientX;
    const sy = e.clientY;
    const cx = rect.left + o.x * rect.width;
    const cy = rect.top + o.y * rect.height;
    const a0 = Math.atan2(sy - cy, sx - cx);
    const d0 = Math.max(Math.hypot(sx - cx, sy - cy), 1);
    let moved = false;
    let last: Partial<Overlay> | null = null;

    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      // Дрожь руки при клике — не сдвиг
      if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 3) return;
      moved = true;
      let guideX = false;
      let guideY = false;
      if (mode === "move") {
        let x = clamp(o.x + (ev.clientX - sx) / rect.width, 0, 1);
        let y = clamp(o.y + (ev.clientY - sy) / rect.height, 0, 1);
        // Липнет к центру кадра (Alt — без этого), как край клипа к словам
        if (!ev.altKey && Math.abs(x - 0.5) * rect.width < 6) [x, guideX] = [0.5, true];
        if (!ev.altKey && Math.abs(y - 0.5) * rect.height < 6) [y, guideY] = [0.5, true];
        last = { x: r4(x), y: r4(y) };
      } else if (mode === "scale") {
        let s = clamp((o.scale * Math.hypot(ev.clientX - cx, ev.clientY - cy)) / d0, SCALE_MIN, SCALE_MAX);
        if (!ev.altKey && Math.abs(s - 1) < 0.04) s = 1;
        last = { scale: Math.round(s * 100) / 100 };
      } else {
        let deg = o.rotate + ((Math.atan2(ev.clientY - cy, ev.clientX - cx) - a0) * 180) / Math.PI;
        deg = ((((deg + 180) % 360) + 360) % 360) - 180;
        deg = ev.shiftKey ? Math.round(deg / 15) * 15 : Math.round(deg);
        if (!ev.altKey && Math.abs(deg) <= 3) deg = 0;
        last = { rotate: clamp(deg, -ROTATE_MAX, ROTATE_MAX) };
      }
      setLive({ id: o.id, patch: last, guideX, guideY });
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      stopGesture.current = null;
    };
    // Отпустили — одно изменение в состояние редактора (и в браузер), а не по одному на каждый кадр движения
    const end = (ev: PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      stop();
      setLive(null);
      if (last) onChange(o.id, last);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    stopGesture.current = stop;
  }

  function onKey(e: ReactKeyboardEvent<HTMLDivElement>, o: Overlay) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const step = e.shiftKey ? 0.05 : 0.01;
    const turn = e.shiftKey ? 15 : 5;
    let patch: Partial<Overlay> | null = null;
    // e.code — физическая клавиша: в русской раскладке [ и ] — это Х и Ъ
    if (e.key === "ArrowLeft") patch = { x: r4(clamp(o.x - step, 0, 1)) };
    else if (e.key === "ArrowRight") patch = { x: r4(clamp(o.x + step, 0, 1)) };
    else if (e.key === "ArrowUp") patch = { y: r4(clamp(o.y - step, 0, 1)) };
    else if (e.key === "ArrowDown") patch = { y: r4(clamp(o.y + step, 0, 1)) };
    else if (e.code === "Equal" || e.code === "NumpadAdd") patch = { scale: clamp(Math.round((o.scale + 0.1) * 100) / 100, SCALE_MIN, SCALE_MAX) };
    else if (e.code === "Minus" || e.code === "NumpadSubtract") patch = { scale: clamp(Math.round((o.scale - 0.1) * 100) / 100, SCALE_MIN, SCALE_MAX) };
    else if (e.code === "BracketLeft") patch = { rotate: clamp(o.rotate - turn, -ROTATE_MAX, ROTATE_MAX) };
    else if (e.code === "BracketRight") patch = { rotate: clamp(o.rotate + turn, -ROTATE_MAX, ROTATE_MAX) };
    else if (e.key === "Escape") {
      e.preventDefault();
      onSelect(null);
      return;
    } else return;
    e.preventDefault();
    onChange(o.id, patch);
  }

  return (
    <div ref={root} className="pointer-events-none absolute inset-0">
      {/* Надписи — в пикселях кадра и обрезаны его краями, как в готовом видео */}
      <div className="absolute inset-0 overflow-hidden rounded-lg">
        <div
          className="absolute left-0 top-0 origin-top-left"
          style={{ width: canvas.w, height: canvas.h, transform: `scale(${k})` }}
        >
          {shown.map((raw) => {
            const o = view(raw);
            return (
              <div
                key={o.id}
                data-ovl=""
                aria-hidden="true"
                ref={o.id === selected ? setSelEl : undefined}
                onPointerDown={(e) => begin(e, raw, "move")}
                className="pointer-events-auto absolute cursor-move touch-none select-none"
                style={{
                  left: o.x * canvas.w,
                  top: o.y * canvas.h,
                  width: "max-content",
                  transform: `translate(-50%, -50%) rotate(${o.rotate}deg) scale(${o.scale})`,
                }}
              >
                <OverlayView o={o} accent={accent} fonts={fonts} />
              </div>
            );
          })}
        </div>
      </div>

      {live?.guideX && <div className="ovl-guide ovl-guide-x" aria-hidden="true" />}
      {live?.guideY && <div className="ovl-guide ovl-guide-y" aria-hidden="true" />}

      {/* Рамка выбранной надписи — в пикселях экрана: ручки одного размера при любом масштабе */}
      {cur && sel && measured && (
        <div
          ref={boxRef}
          data-ovl=""
          tabIndex={0}
          role="group"
          aria-roledescription={t.boxRole}
          aria-label={t.boxAria(overlayName(cur, t))}
          onPointerDown={(e) => begin(e, sel, "move")}
          onKeyDown={(e) => onKey(e, sel)}
          className="ovl-box pointer-events-auto"
          style={{
            left: cur.x * box.w,
            top: cur.y * box.h,
            width: measured.w * cur.scale * k + 8,
            height: measured.h * cur.scale * k + 8,
            transform: `translate(-50%, -50%) rotate(${cur.rotate}deg)`,
          }}
        >
          <span className="ovl-stem" aria-hidden="true" />
          <span
            className="ovl-handle ovl-handle-rotate"
            title={t.rotateHandle}
            aria-hidden="true"
            onPointerDown={(e) => begin(e, sel, "rotate")}
          />
          <span
            className="ovl-handle ovl-handle-scale"
            title={t.scaleHandle}
            aria-hidden="true"
            onPointerDown={(e) => begin(e, sel, "scale")}
          />
        </div>
      )}

      {/* Удалили (Delete или в панели) — можно вернуть; живой регион есть всегда, чтобы диктор прочёл сообщение */}
      <div role="status" aria-live="polite" className="absolute inset-x-0 bottom-4 flex justify-center px-3">
        {removed && (
          <div
            data-ovl=""
            className="pointer-events-auto flex max-w-full items-center gap-3 rounded-md bg-black/80 px-3 py-1.5 text-[12px] text-white shadow-lg backdrop-blur"
          >
            <span className="min-w-0 truncate">{t.removed(overlayName(removed, t))}</span>
            <button
              type="button"
              onClick={onUndo}
              className="shrink-0 cursor-pointer font-semibold text-[#f9dc0c] hover:underline"
            >
              {t.undo}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
