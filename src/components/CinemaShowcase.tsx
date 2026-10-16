"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { ArrowRight, Clapperboard } from "lucide-react";
import { useLocale } from "@/i18n/client";
import cinema from "@/i18n/dict/cinema";
import { useReducedMotion } from "@/lib/useReducedMotion";

const START = 52; // ручка чуть правее середины: «Кино» видно сразу

/**
 * Витрина стиля монтажа «Кино» на главной: тёмный «экран» на бумажном столе. Слева — что умеет стиль, справа —
 * тот же кусок подкаста как снято и в «Кино» (собран самим движком: public/demo/cinema*.mp4), между ними шторка.
 * Тянут мышью или пальцем за любое место кадра, стрелками с клавиатуры; при первом показе шторка сама
 * проезжает туда-обратно. Оба видео идут в такт и играют, только пока блок на экране.
 */
export default function CinemaShowcase() {
  const t = cinema[useLocale()];
  const [pos, setPos] = useState(START);
  const [touched, setTouched] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const film = useRef<HTMLVideoElement>(null);
  const raw = useRef<HTMLVideoElement>(null);
  const dragging = useRef(false);
  const motionOk = !useReducedMotion();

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

  // Играют, пока блок на экране; «как снято» держится за «Кино» — кадр в кадр
  useEffect(() => {
    const el = box.current;
    const a = film.current;
    const b = raw.current;
    if (!el || !a || !b || !motionOk) return;
    const sync = () => {
      if (Math.abs(b.currentTime - a.currentTime) > 0.08) b.currentTime = a.currentTime;
    };
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) {
        a.play().catch(() => {});
        b.play().catch(() => {});
      } else {
        a.pause();
        b.pause();
      }
    });
    io.observe(el);
    a.addEventListener("timeupdate", sync);
    return () => {
      io.disconnect();
      a.removeEventListener("timeupdate", sync);
    };
  }, [motionOk]);

  const moveTo = (clientX: number) => {
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    setPos(Math.min(Math.max(((clientX - r.left) / r.width) * 100, 0), 100));
  };
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    dragging.current = true;
    setTouched(true);
    e.currentTarget.setPointerCapture(e.pointerId);
    moveTo(e.clientX);
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => dragging.current && moveTo(e.clientX);
  const onUp = () => {
    dragging.current = false;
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

        {/* Экран: 9:16, слева от шторки — как снято, справа — «Кино» */}
        <div className="mx-auto w-[min(300px,78vw)] md:w-[300px]">
          <div
            ref={box}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            className="cin-screen relative aspect-[9/16] w-full cursor-ew-resize touch-pan-y select-none overflow-hidden rounded-[22px] bg-black"
          >
            <video
              ref={film}
              src={t.video}
              poster={t.poster}
              muted
              loop
              playsInline
              preload="none"
              className="absolute inset-0 h-full w-full object-cover"
            />
            <div className="absolute inset-0" style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }}>
              <video
                ref={raw}
                src="/demo/loop.mp4"
                poster="/demo/loop.jpg"
                muted
                loop
                playsInline
                preload="none"
                className="absolute inset-0 h-full w-full object-cover"
              />
            </div>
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
