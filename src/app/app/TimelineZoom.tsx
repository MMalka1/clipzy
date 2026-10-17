"use client";

import { type RefObject, memo, useEffect, useRef, useState } from "react";
import { Minus, Plus } from "lucide-react";
import { useLocale } from "@/i18n/client";
import montage from "@/i18n/dict/montage";

/*
 * Зум таймлайна. Таймлайн — дорожка во весь ролик, всё на ней (клипы, края, вырезки, тизер, курсор) стоит в процентах
 * длины видео, а указатель переводится во время по размеру дорожки. Поэтому зум — это просто окно: дорожку растягиваем
 * (ширина = длина / видимый кусок) и сдвигаем, а всё на ней работает как раньше, только точнее.
 * Волна рисуется отдельно, на холсте во всю ширину окна, — только видимый кусок и подробно.
 * Когда выбран клип — окно само встаёт на клип с запасом по бокам; щипок, Ctrl + колесо и кнопки «−» «+» — свой зум.
 */

export type View = { v0: number; v1: number };
type Range = { start: number; end: number };

const MIN_SPAN = 3; // ближе 3 с не приближаем
const PAD = 0.3; // клип в окне — с запасом 30% его длины с каждой стороны (не меньше 2 с)
const PREF_KEY = "clipzy:timeline:v1";

function fit(v0: number, span: number, d: number): View {
  const s = Math.min(Math.max(span, Math.min(MIN_SPAN, d)), d);
  const a = Math.min(Math.max(v0, 0), d - s);
  return { v0: a, v1: a + s };
}

/** Окно «по клипу»: клип и немного вокруг — видно, куда тянуть края */
export function clipView(r: Range, d: number): View {
  const pad = Math.max((r.end - r.start) * PAD, 2);
  return fit(r.start - pad, r.end - r.start + 2 * pad, d);
}

export function useTimelineZoom(duration: number, clip: Range | null, clipId: string, time: number, playing: boolean) {
  const d = duration || 1;
  // «по клипу» или «весь ролик» — что человек выбрал в последний раз (помним между заходами)
  const [pref, setPref] = useState<"clip" | "all">("clip");
  useEffect(() => {
    try {
      if (localStorage.getItem(PREF_KEY) === "all") queueMicrotask(() => setPref("all"));
    } catch {}
  }, []);
  // Свой зум — щипок, колесо, кнопки, следование за курсором. Привязан к клипу: выбрали другой — снова по режиму.
  // Ключ — номер клипа, а не края: пока тянут край, окно не должно ехать вслед за ним
  const key = clipId;
  const [own, setOwn] = useState<{ key: string; view: View } | null>(null);
  const auto: View = pref === "clip" && clip && clip.end - clip.start < d * 0.75 ? clipView(clip, d) : { v0: 0, v1: d };
  const view = own && own.key === key ? fit(own.view.v0, own.view.v1 - own.view.v0, d) : auto;
  const span = view.v1 - view.v0;
  const zoomed = span < d * 0.985;

  const viewRef = useRef(view);
  useEffect(() => {
    viewRef.current = view;
  });
  const set = (v: View) => setOwn({ key, view: fit(v.v0, v.v1 - v.v0, d) });

  /** Приблизить в f раз вокруг момента at (по умолчанию — середина окна) */
  const zoomBy = (f: number, at?: number) => {
    const cur = viewRef.current;
    const s0 = cur.v1 - cur.v0;
    const s1 = Math.min(Math.max(s0 / f, Math.min(MIN_SPAN, d)), d);
    const anchor = at ?? (cur.v0 + cur.v1) / 2;
    const v0 = anchor - (anchor - cur.v0) * (s1 / s0);
    set({ v0, v1: v0 + s1 });
  };
  const panBy = (dt: number) => {
    const cur = viewRef.current;
    set({ v0: cur.v0 + dt, v1: cur.v1 + dt });
  };
  /** Момент t должен быть виден (тянут край к границе окна, курсор ушёл за окно) — сдвигаем окно */
  const reveal = (t: number, margin = 0.04) => {
    const cur = viewRef.current;
    const s = cur.v1 - cur.v0;
    if (t < cur.v0 + s * margin) set({ v0: t - s * margin, v1: t - s * margin + s });
    else if (t > cur.v1 - s * margin) set({ v0: t + s * margin - s, v1: t + s * margin });
  };
  const choose = (p: "clip" | "all") => {
    setPref(p);
    setOwn(null);
    try {
      localStorage.setItem(PREF_KEY, p);
    } catch {}
  };

  // Играет и курсор ушёл за окно — листаем: курсор снова у левого края (как страница в монтажке)
  useEffect(() => {
    if (!playing || !zoomed || (time >= view.v0 && time <= view.v1)) return;
    const s = view.v1 - view.v0;
    const next = fit(time - s * 0.08, s, d);
    queueMicrotask(() => setOwn({ key, view: next }));
  }, [playing, zoomed, time, view.v0, view.v1, d, key]);

  return { view, zoomed, pref, choose, zoomBy, panBy, reveal, set };
}

export type TimelineZoom = ReturnType<typeof useTimelineZoom>;

/**
 * Жесты на окне таймлайна: Ctrl/⌘ + колесо и щипок на тачпаде — зум вокруг указателя; колесо при зуме — листать;
 * два пальца на телефоне — зум и сдвиг (то, что под пальцами, остаётся под ними). Пока два пальца на экране,
 * pinching.current = true — таймлайн не перематывает. Слушатели — свои (не React): колесу нужен passive: false
 */
export function useZoomGestures(
  viewport: RefObject<HTMLDivElement | null>,
  zoom: TimelineZoom,
  duration: number,
): RefObject<boolean> {
  const pinching = useRef(false);
  const zoomRef = useRef(zoom);
  useEffect(() => {
    zoomRef.current = zoom;
  });
  useEffect(() => {
    const el = viewport.current;
    if (!el || !duration) return;
    const timeAt = (clientX: number) => {
      const r = el.getBoundingClientRect();
      const { v0, v1 } = zoomRef.current.view;
      return v0 + ((clientX - r.left) / r.width) * (v1 - v0);
    };
    const onWheel = (e: WheelEvent) => {
      const z = zoomRef.current;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        z.zoomBy(Math.exp(-e.deltaY * 0.004), timeAt(e.clientX));
      } else if (z.zoomed && (Math.abs(e.deltaX) > 0.5 || e.shiftKey || Math.abs(e.deltaY) > 0.5)) {
        e.preventDefault();
        const px = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        const r = el.getBoundingClientRect();
        z.panBy((px / r.width) * (z.view.v1 - z.view.v0));
      }
    };
    const touches = new Map<number, number>();
    let start: { dist: number; mid: number; view: View } | null = null;
    const down = (e: PointerEvent) => {
      if (e.pointerType !== "touch") return;
      touches.set(e.pointerId, e.clientX);
      if (touches.size === 2) {
        const [a, b] = [...touches.values()];
        start = { dist: Math.max(Math.abs(a - b), 8), mid: (a + b) / 2, view: zoomRef.current.view };
        pinching.current = true;
      }
    };
    const move = (e: PointerEvent) => {
      if (!touches.has(e.pointerId)) return;
      touches.set(e.pointerId, e.clientX);
      if (!start || touches.size < 2) return;
      e.preventDefault();
      const [a, b] = [...touches.values()];
      const r = el.getBoundingClientRect();
      const s0 = start.view.v1 - start.view.v0;
      const s1 = s0 / (Math.max(Math.abs(a - b), 8) / start.dist);
      // момент под серединой пальцев в начале щипка остаётся под их серединой сейчас
      const t = start.view.v0 + ((start.mid - r.left) / r.width) * s0;
      const v0 = t - (((a + b) / 2 - r.left) / r.width) * s1;
      zoomRef.current.set({ v0, v1: v0 + s1 });
    };
    const up = (e: PointerEvent) => {
      touches.delete(e.pointerId);
      if (touches.size < 2) start = null;
      if (touches.size === 0) pinching.current = false;
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("pointerdown", down, true);
    el.addEventListener("pointermove", move, true);
    el.addEventListener("pointerup", up, true);
    el.addEventListener("pointercancel", up, true);
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("pointerdown", down, true);
      el.removeEventListener("pointermove", move, true);
      el.removeEventListener("pointerup", up, true);
      el.removeEventListener("pointercancel", up, true);
    };
  }, [viewport, duration]);
  return pinching;
}

/**
 * Волна видимого куска на холсте: столбик на 3 px окна, его высота — громкость (максимум) за это время.
 * peaks — громкость по всему видео равными долями. Подсвеченные куски (клип без вырезок) — жёлтым
 */
export const WaveCanvas = memo(function WaveCanvas({
  peaks,
  duration,
  view,
  highlight,
  className = "",
}: {
  peaks: number[];
  duration: number;
  view: View;
  highlight: [number, number][];
  className?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const hl = JSON.stringify(highlight);
  useEffect(() => {
    const c = ref.current;
    if (!c || !w || !duration || !peaks.length) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const h = c.clientHeight;
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
    const x = c.getContext("2d");
    if (!x) return;
    x.setTransform(dpr, 0, 0, dpr, 0, 0);
    x.clearRect(0, 0, w, h);
    const style = getComputedStyle(c);
    const base = style.color;
    const lit = style.getPropertyValue("--color-signal").trim() || "#f9dc0c";
    const ranges = JSON.parse(hl) as [number, number][];
    const n = peaks.length;
    const step = 3;
    const bars = Math.floor(w / step);
    const span = view.v1 - view.v0;
    for (let i = 0; i < bars; i++) {
      const ta = view.v0 + (i / bars) * span;
      const tb = view.v0 + ((i + 1) / bars) * span;
      const ia = Math.floor((ta / duration) * n);
      const ib = Math.max(ia + 1, Math.ceil((tb / duration) * n));
      let p = 0;
      for (let k = Math.max(0, ia); k < Math.min(n, ib); k++) p = Math.max(p, peaks[k]);
      if (ia >= n) break;
      const bh = Math.max(1.5, p * h * 0.9);
      const mid = ((ta + tb) / 2) / duration;
      x.fillStyle = ranges.some(([a, b]) => mid >= a && mid <= b) ? lit : base;
      x.fillRect(i * step, (h - bh) / 2, 1.8, bh);
    }
  }, [w, peaks, duration, view.v0, view.v1, hl]);
  return <canvas ref={ref} aria-hidden="true" className={className} />;
});

/** Полоска-обзор под таймлайном (видна при зуме): где на всём видео окно; тянется пальцем и мышью */
export function ZoomOverview({ zoom, duration, clip }: { zoom: TimelineZoom; duration: number; clip: Range | null }) {
  const t = montage[useLocale()];
  const track = useRef<HTMLDivElement>(null);
  const grab = useRef<{ x: number; v0: number } | null>(null);
  if (!zoom.zoomed || !duration) return null;
  const { v0, v1 } = zoom.view;
  const at = (clientX: number) => {
    const r = track.current!.getBoundingClientRect();
    return ((clientX - r.left) / r.width) * duration;
  };
  return (
    <div
      ref={track}
      role="scrollbar"
      aria-label={t.zoomOverview}
      aria-controls="timeline"
      aria-orientation="horizontal"
      aria-valuemin={0}
      aria-valuemax={Math.round(duration)}
      aria-valuenow={Math.round(v0)}
      tabIndex={-1}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        const t0 = at(e.clientX);
        // мимо окна — окно встаёт серединой туда
        if (t0 < v0 || t0 > v1) zoom.set({ v0: t0 - (v1 - v0) / 2, v1: t0 + (v1 - v0) / 2 });
        grab.current = { x: e.clientX, v0: t0 < v0 || t0 > v1 ? t0 - (v1 - v0) / 2 : v0 };
      }}
      onPointerMove={(e) => {
        if (!grab.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const r = e.currentTarget.getBoundingClientRect();
        const nv0 = grab.current.v0 + ((e.clientX - grab.current.x) / r.width) * duration;
        zoom.set({ v0: nv0, v1: nv0 + (v1 - v0) });
      }}
      onPointerUp={() => (grab.current = null)}
      className="relative mt-1.5 h-2 cursor-pointer touch-none rounded-full bg-raised pointer-coarse:h-3"
    >
      {clip && (
        <span
          className="absolute inset-y-0 rounded-full bg-signal/40"
          style={{ left: `${(clip.start / duration) * 100}%`, width: `${((clip.end - clip.start) / duration) * 100}%` }}
        />
      )}
      <span
        className="absolute inset-y-0 rounded-full border border-fg/60 bg-fg/15"
        style={{ left: `${(v0 / duration) * 100}%`, width: `max(10px, ${((v1 - v0) / duration) * 100}%)` }}
      />
    </div>
  );
}

/** Кнопки зума: «−» «+» и «Клип / Весь ролик» */
export function ZoomControls({ zoom, hasClip }: { zoom: TimelineZoom; hasClip: boolean }) {
  const t = montage[useLocale()];
  // На сенсорном экране «−» «+» не нужны — там щипок, а место в строке дорого
  const btn =
    "flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-dim transition-colors hover:bg-raised hover:text-fg pointer-coarse:hidden";
  return (
    <div className="flex items-center gap-1">
      <button type="button" onClick={() => zoom.zoomBy(1 / 1.6)} aria-label={t.zoomOut} title={t.zoomOut} className={btn}>
        <Minus className="h-4 w-4" aria-hidden="true" />
      </button>
      <button type="button" onClick={() => zoom.zoomBy(1.6)} aria-label={t.zoomIn} title={t.zoomIn} className={btn}>
        <Plus className="h-4 w-4" aria-hidden="true" />
      </button>
      {hasClip && (
        <div role="radiogroup" aria-label={t.zoomFit} className="ml-1 flex rounded-md border border-line p-0.5 font-mono text-[10px] uppercase">
          {(["clip", "all"] as const).map((p) => (
            <button
              key={p}
              type="button"
              role="radio"
              aria-checked={zoom.pref === p}
              onClick={() => zoom.choose(p)}
              className={`h-6 cursor-pointer rounded px-2 transition-colors pointer-coarse:h-8 ${
                zoom.pref === p ? "bg-raised text-fg" : "text-faint hover:text-dim"
              }`}
            >
              {p === "clip" ? (
                t.zoomClip
              ) : (
                <>
                  <span className="sm:hidden">{t.zoomAllShort}</span>
                  <span className="max-sm:hidden">{t.zoomAll}</span>
                </>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
