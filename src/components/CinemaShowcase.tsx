"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { ArrowRight, Clapperboard } from "lucide-react";
import { useLocale } from "@/i18n/client";
import cinema from "@/i18n/dict/cinema";
import { useReducedMotion } from "@/lib/useReducedMotion";
import { saveData } from "./saveData";

const START = 52; // шторка чуть правее середины: «Кино» видно сразу
const HALF_W = 576; // ширина каждой половины в ролике «рядом» (как снято | «Кино»), высота — 1024
const HALF_H = 1024;
const DRAG_SLOP = 8; // палец сдвинулся вбок на столько — это шторка; раньше вертикально — это прокрутка страницы

/**
 * Витрина стиля монтажа «Кино» на главной: тёмный «экран» на бумажном столе. Слева — что умеет стиль, справа —
 * тот же кусок подкаста как снято и в «Кино» со шторкой между ними. Оба варианта лежат в ОДНОМ ролике рядом
 * (public/demo/cinema-compare*.mp4, «Кино» собрано самим движком из loop.mp4): холст рисует левую часть кадра
 * из одной половины, правую — из другой. Поэтому половины совпадают кадр в кадр и качается один файл.
 * Шторку тянут мышью, пальцем вбок (вертикальный жест — обычная прокрутка) или стрелками; при первом показе
 * она сама проезжает туда-обратно. Ролик идёт, только пока блок на экране; без движения и при экономии трафика —
 * стоит обложка (тот же кадр «рядом»).
 */
export default function CinemaShowcase() {
  const t = cinema[useLocale()];
  const [pos, setPos] = useState(START);
  const [touched, setTouched] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const poster = useRef<HTMLImageElement | null>(null);
  const posRef = useRef(START);
  const drag = useRef<{ id: number; x: number; y: number; on: boolean; touch: boolean } | null>(null);
  const motionOk = !useReducedMotion();

  /** Кадр на холст: левее шторки — «как снято», правее — «Кино» */
  const draw = () => {
    const c = canvas.current?.getContext("2d");
    const v = video.current;
    const src = v && v.readyState >= 2 ? v : poster.current?.complete ? poster.current : null;
    if (!c || !src) return;
    const x = Math.round((posRef.current / 100) * HALF_W);
    if (x > 0) c.drawImage(src, 0, 0, x, HALF_H, 0, 0, x, HALF_H);
    if (x < HALF_W) c.drawImage(src, HALF_W + x, 0, HALF_W - x, HALF_H, x, 0, HALF_W - x, HALF_H);
  };
  const drawRef = useRef(draw);
  useEffect(() => {
    drawRef.current = draw;
  });

  // Шторка сдвинулась — перерисовать (на паузе тоже)
  useEffect(() => {
    posRef.current = pos;
    drawRef.current();
  }, [pos]);

  // Обложка — сразу на холст, пока ролик не пошёл (и навсегда — без движения или при экономии трафика)
  useEffect(() => {
    const img = new Image();
    img.src = t.poster;
    poster.current = img;
    img.onload = () => drawRef.current();
  }, [t.poster]);

  // Шторка сама проезжает один раз, когда блок показался и его ещё не трогали
  useEffect(() => {
    const el = box.current;
    if (!el || !motionOk || touched) return;
    let raf = 0;
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        io.disconnect();
        const t0 = performance.now();
        const step = (now: number) => {
          const k = Math.min((now - t0) / 2200, 1);
          setPos(START - Math.sin(k * Math.PI * 2) * 30 * (1 - k * 0.4));
          if (k < 1) raf = requestAnimationFrame(step);
          else setPos(START);
        };
        raf = requestAnimationFrame(step);
      },
      { threshold: 0.6 },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [motionOk, touched]);

  // Ролик играет, пока блок на экране; каждый новый кадр — на холст. Смена языка меняет src — всё заново
  useEffect(() => {
    const el = box.current;
    const v = video.current;
    if (!el || !v || !motionOk || saveData()) return;
    let raf = 0;
    const loop = () => {
      drawRef.current();
      raf = requestAnimationFrame(loop);
    };
    const io = new IntersectionObserver(([e]) => {
      cancelAnimationFrame(raf);
      if (e.isIntersecting) {
        v.play().catch(() => {});
        raf = requestAnimationFrame(loop);
      } else {
        v.pause();
      }
    });
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
      v.pause();
    };
  }, [motionOk, t.video]);

  const moveTo = (clientX: number) => {
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    setPos(Math.min(Math.max(((clientX - r.left) / r.width) * 100, 0), 100));
  };
  const begin = (e: PointerEvent<HTMLDivElement>) => {
    drag.current!.on = true;
    setTouched(true);
    e.currentTarget.setPointerCapture(e.pointerId);
    moveTo(e.clientX);
  };
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, on: false, touch: e.pointerType === "touch" };
    if (e.pointerType !== "touch") begin(e); // мышь и перо — сразу; палец — когда понятно, что это вбок
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    if (d.on) return moveTo(e.clientX);
    const dx = Math.abs(e.clientX - d.x);
    if (d.touch && dx > DRAG_SLOP && dx > Math.abs(e.clientY - d.y)) begin(e);
  };
  const onUp = () => {
    drag.current = null;
  };
  const onKey = (e: KeyboardEvent) => {
    const d = e.key === "ArrowLeft" ? -5 : e.key === "ArrowRight" ? 5 : e.key === "Home" ? -100 : e.key === "End" ? 100 : 0;
    if (!d) return;
    e.preventDefault();
    setTouched(true);
    setPos((p) => Math.min(Math.max(p + d, 0), 100));
  };

  return (
    <div className="cin-show">
      <span className="cin-show-light" aria-hidden="true" />
      <div className="relative grid items-center gap-8 px-5 py-8 sm:px-8 sm:py-10 md:grid-cols-[minmax(0,1fr)_auto] md:gap-12 md:px-12 md:py-12">
        <div className="min-w-0 text-white">
          <span className="inline-flex items-center gap-2 rounded-full bg-[#ffb800] px-2.5 py-1 text-[11px] font-bold uppercase tracking-[0.14em] text-black">
            <Clapperboard className="h-3.5 w-3.5" aria-hidden="true" />
            {t.badge}
          </span>
          <h2 className="mt-4 font-[family-name:var(--font-oswald)] text-[44px] font-bold uppercase leading-[0.98] tracking-tight [text-wrap:balance] sm:text-[56px] lg:text-[64px]">
            {t.title[0]}
            <span className="cin-gold">{t.title[1]}</span>
          </h2>
          <p className="mt-4 max-w-[46ch] text-[16px] leading-relaxed text-white/75 sm:text-[17px]">{t.lead}</p>
          <ul className="mt-5 space-y-2.5">
            {t.points.map((p) => (
              <li key={p} className="flex items-start gap-3 text-[15px] leading-snug text-white/90">
                <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rotate-45 bg-[#ffb800]" aria-hidden="true" />
                {p}
              </li>
            ))}
          </ul>
          <Link
            href="/app"
            className="mt-7 inline-flex h-12 items-center gap-2 rounded-full bg-[#ffb800] px-6 text-[15px] font-semibold text-black transition-[transform,box-shadow] hover:-translate-y-0.5 hover:shadow-[0_10px_30px_-10px_rgba(255,184,0,0.8)]"
          >
            {t.cta}
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>

        {/* Экран 9:16: левее шторки — как снято, правее — «Кино» */}
        <div className="mx-auto w-full max-w-[300px] md:w-[300px]">
          <div
            ref={box}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            className="cin-screen relative aspect-[9/16] w-full cursor-ew-resize touch-pan-y select-none overflow-hidden rounded-[22px] bg-black"
          >
            {/* Сам ролик «рядом» не показываем — его кадры рисует холст */}
            <video
              ref={video}
              src={t.video}
              muted
              loop
              playsInline
              preload="none"
              aria-hidden="true"
              tabIndex={-1}
              className="pointer-events-none absolute left-0 top-0 h-px w-px opacity-0"
            />
            <canvas ref={canvas} width={HALF_W} height={HALF_H} aria-label={t.aria} className="absolute inset-0 h-full w-full" />
            <span className="cin-tag left-3" style={{ opacity: pos > 18 ? 1 : 0 }}>
              {t.before}
            </span>
            <span className="cin-tag cin-tag-gold right-3" style={{ opacity: pos < 82 ? 1 : 0 }}>
              {t.after}
            </span>

            <div className="cin-split" style={{ left: `${pos}%` }} aria-hidden="true" />
            <div className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2" style={{ left: `${pos}%` }}>
              {!touched && motionOk && <span className="absolute inset-0 animate-ping rounded-full bg-[#ffb800]/50" aria-hidden="true" />}
              <button
                type="button"
                role="slider"
                aria-label={t.aria}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(pos)}
                onKeyDown={onKey}
                className="relative flex h-11 w-11 cursor-ew-resize items-center justify-center rounded-full bg-[#ffb800] text-black shadow-[0_6px_20px_rgba(0,0,0,0.55)] outline-offset-4"
              >
                <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2.4} aria-hidden="true">
                  <path d="M9 6l-6 6 6 6M15 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
            </div>
          </div>
          <p className="mt-3 text-center text-[13px] text-white/55">{t.drag}</p>
        </div>
      </div>
    </div>
  );
}
