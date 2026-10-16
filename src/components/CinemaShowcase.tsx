"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, Clapperboard } from "lucide-react";
import { useLocale } from "@/i18n/client";
import cinema from "@/i18n/dict/cinema";
import { useReducedMotion } from "@/lib/useReducedMotion";
import { saveData } from "./saveData";

const HALF_W = 576; // ширина каждой половины в ролике «рядом» (как снято | «Кино»), высота — 1024
const HALF_H = 1024;
const FADE_MS = 320; // перетекание «Как снято» ↔ «Кино»
const POSTER_AT = 4.4; // обложка — кадр с крупной суммой

type Mode = "raw" | "film";

/**
 * Витрина стиля монтажа «Кино» на главной — «показ в кинозале»: слева что умеет стиль, справа телефон с роликом.
 * Ролик «рядом» (public/demo/cinema-compare*.mp4: как снято | «Кино», собран самим движком из loop.mp4) рисует
 * холст — целиком одну половину; переключатель над телефоном плавно перетекает между ними, кадр в кадр.
 * Список приёмов идёт в такт ролику: пункт горит, пока этот приём на экране, под ним бежит полоска; нажатие
 * перематывает к нему. Ролик играет, только пока блок на экране; без движения и при экономии трафика — обложка.
 */
export default function CinemaShowcase() {
  const t = cinema[useLocale()];
  const [mode, setMode] = useState<Mode>("film");
  const [now, setNow] = useState(POSTER_AT);
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const poster = useRef<HTMLImageElement | null>(null);
  const fade = useRef<{ from: Mode; to: Mode; at: number }>({ from: "film", to: "film", at: 0 });
  const motionOk = !useReducedMotion();

  /** Кадр на холст: половина ролика целиком; во время переключения — вторая поверх первой с растущей прозрачностью */
  const draw = () => {
    const c = canvas.current?.getContext("2d");
    const v = video.current;
    const src = v && v.readyState >= 2 ? v : poster.current?.complete && poster.current.naturalWidth ? poster.current : null;
    if (!c || !src) return false;
    const { from, to, at } = fade.current;
    const k = Math.min((performance.now() - at) / FADE_MS, 1);
    const half = (m: Mode) => (m === "raw" ? 0 : HALF_W);
    c.globalAlpha = 1;
    c.drawImage(src, half(k < 1 ? from : to), 0, HALF_W, HALF_H, 0, 0, HALF_W, HALF_H);
    if (k < 1) {
      c.globalAlpha = k * k * (3 - 2 * k);
      c.drawImage(src, half(to), 0, HALF_W, HALF_H, 0, 0, HALF_W, HALF_H);
      c.globalAlpha = 1;
    }
    return k < 1; // ещё перетекает — рисовать следующий кадр
  };
  const drawRef = useRef(draw);
  useEffect(() => {
    drawRef.current = draw;
  });

  // Обложка — сразу на холст (и навсегда — без движения или при экономии трафика)
  useEffect(() => {
    const img = new Image();
    img.src = t.poster;
    poster.current = img;
    img.onload = () => drawRef.current();
  }, [t.poster]);

  // Переключили вид — перетекаем; на паузе докручиваем перетекание своими кадрами
  useEffect(() => {
    const f = fade.current;
    if (f.to === mode) return;
    fade.current = { from: f.to, to: mode, at: motionOk ? performance.now() : 0 };
    let raf = 0;
    const step = () => {
      if (drawRef.current() && video.current?.paused !== false) raf = requestAnimationFrame(step);
    };
    step();
    return () => cancelAnimationFrame(raf);
  }, [mode, motionOk]);

  // Ролик играет, пока блок на экране: каждый кадр — на холст, время — в список приёмов (10 раз в секунду хватает)
  useEffect(() => {
    const el = box.current;
    const v = video.current;
    if (!el || !v || !motionOk || saveData()) return;
    let raf = 0;
    let last = 0;
    const loop = (ts: number) => {
      drawRef.current();
      if (ts - last > 100) {
        last = ts;
        setNow(v.currentTime);
      }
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

  /** Нажали на приём — ролик к моменту, где он виден лучше всего (на паузе — подгружаем и показываем этот кадр) */
  const seek = (s: number) => {
    const v = video.current;
    if (!v) return;
    if (v.preload === "none") v.preload = "auto";
    v.currentTime = s;
    setNow(s);
    v.addEventListener("seeked", () => drawRef.current(), { once: true });
  };

  const active = t.steps.findIndex((s) => now >= s.start && now < s.end);

  return (
    <div className="cin-show">
      {/* карточку держит мятный скотч */}
      <span className="tape cin-tape" style={{ left: 30, top: -13, rotate: "-4deg" }} aria-hidden="true" />
      <span className="tape cin-tape" style={{ right: 40, bottom: -13, rotate: "3deg" }} aria-hidden="true" />
      <div className="relative grid gap-y-8 px-5 py-9 sm:px-9 sm:py-11 md:grid-cols-[minmax(0,1fr)_300px] md:gap-x-14 md:gap-y-0 md:px-12 md:py-14">
        <div className="min-w-0 md:col-start-1 md:row-start-1">
          <span className="cin-badge">
            <Clapperboard className="h-3.5 w-3.5" aria-hidden="true" />
            {t.badge}
          </span>
          <h2 className="mt-4 font-[family-name:var(--font-oswald)] text-[46px] font-bold uppercase leading-[0.95] tracking-tight [text-wrap:balance] sm:text-[58px] lg:text-[68px]">
            {t.title[0]}
            <span className="cin-mint">{t.title[1]}</span>
          </h2>
          <p className="mt-4 max-w-[44ch] text-[16px] leading-relaxed text-[#f3e7d3]/80 sm:text-[17px]">{t.lead}</p>
        </div>

        {/* Приёмы в такт ролику */}
        <div className="min-w-0 md:col-start-1 md:row-start-2 md:mt-7">
          <ol className="max-w-[30rem] space-y-1">
            {t.steps.map((s, i) => {
              const on = i === active;
              const p = on ? Math.min(Math.max((now - s.start) / (s.end - s.start), 0), 1) : 0;
              return (
                <li key={s.title}>
                  <button
                    type="button"
                    onClick={() => seek(s.at)}
                    aria-label={t.stepLabel(s.title)}
                    aria-current={on ? "step" : undefined}
                    className={`cin-step ${on ? "is-on" : ""}`}
                  >
                    <span className="cin-step-time">{`0:0${Math.floor(s.start)}`}</span>
                    <span className="min-w-0">
                      <span className="cin-step-title">{s.title}</span>
                      <span className="cin-step-text">{s.text}</span>
                      <span className="cin-step-bar" aria-hidden="true">
                        <span style={{ transform: `scaleX(${p})` }} />
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </div>

        <div className="min-w-0 md:col-start-1 md:row-start-3 md:mt-8">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
            <Link href="/app" className="cin-cta">
              {t.cta}
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
            <span className="text-[13px] text-[#f3e7d3]/55">{t.note}</span>
          </div>
        </div>

        {/* Экран: переключатель вида и телефон с роликом. На телефоне — сразу под заголовком, на компьютере — справа */}
        <div ref={box} className="relative row-start-2 mx-auto w-full max-w-[300px] self-center md:col-start-2 md:row-span-3 md:row-start-1">
          <div role="radiogroup" aria-label={t.modeLabel} className="cin-toggle">
            <span className="cin-toggle-thumb" style={{ transform: mode === "film" ? "translateX(100%)" : "none" }} aria-hidden="true" />
            {(["raw", "film"] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={mode === m}
                onClick={() => setMode(m)}
                className={mode === m ? "is-on" : undefined}
              >
                {m === "raw" ? t.raw : t.film}
              </button>
            ))}
          </div>
          <div className="relative mt-5">
            {/* телефон прилеплен к картону уголком скотча */}
            <span className="tape cin-tape" style={{ right: -26, top: 14, rotate: "38deg", width: 82 }} aria-hidden="true" />
            <div className="cin-phone relative aspect-[9/16] w-full overflow-hidden bg-black">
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
              <canvas ref={canvas} width={HALF_W} height={HALF_H} aria-hidden="true" className="absolute inset-0 h-full w-full" />
              <span className={`cin-mode-tag ${mode === "film" ? "is-film" : ""}`} aria-hidden="true">
                {mode === "film" ? t.film : t.raw}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
