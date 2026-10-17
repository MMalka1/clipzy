"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useLocale } from "@/i18n/client";
import cinema from "@/i18n/dict/cinema";
import { cssVars } from "@/lib/cssVars";
import { useReducedMotion } from "@/lib/useReducedMotion";
import CtaIcon from "./CtaIcon";
import { HandArrow, HandCheck, Note, PaperClip } from "./Hand";
import Marked from "./Marked";
import { saveData } from "./saveData";
import { useNear } from "./useNear";

const HALF_W = 576; // ширина каждой половины в ролике «рядом» (как снято | «Кино»), высота — 1024
const HALF_H = 1024;
const FADE_MS = 320; // перетекание «Как снято» ↔ «Кино»
const POSTER_AT = 4.4; // обложка — кадр с крупной суммой

const H2 = "text-[30px] font-extrabold leading-[1.08] tracking-[-0.03em] max-sm:text-balance sm:text-[44px]";
const CTA = "cta relative inline-flex h-12 items-center gap-2 rounded-full bg-fg px-6 font-semibold text-ink transition-transform hover:-rotate-1";

// Обводка восковым карандашом вокруг кадра, который сейчас на экране — та же рука, что на контактном листе в шапке
const RING = "M24 9 C 44 1, 80 2, 93 17 C 103 30, 97 55, 72 64 C 48 72, 13 67, 6 47 C 1 31, 9 15, 31 8 C 42 5, 52 5, 61 7";
const pen = { fill: "none", strokeLinecap: "round", strokeLinejoin: "round", vectorEffect: "non-scaling-stroke" } as const;
// Миниатюры наклеены на лист не ровно
const TILT = [-2.2, 1.6, -1.2, 2];

type Mode = "raw" | "film";

/**
 * Витрина стиля монтажа «Кино» на главной — вещи на столе монтажёра, как остальные блоки страницы:
 * слева ролик в белой фото-рамке под скотчем, справа отпечатанный «монтажный лист» под скрепкой.
 * Ролик «рядом» (public/demo/cinema-compare*.mp4: как снято | «Кино», собран самим движком из loop.mp4) рисует
 * холст — целиком одну половину; переключатель над роликом плавно перетекает между ними, кадр в кадр.
 * Лист идёт в такт ролику: у кадра, что сейчас на экране, — жёлтая обводка, его название закрашивается маркером
 * по мере того, как он идёт, пройденные отмечены красной галочкой; нажатие перематывает к кадру.
 * Ролик играет, только пока блок на экране; без движения и при экономии трафика — обложка.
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
  // Блок ниже первого экрана: обложка и миниатюры листа грузятся, когда до него докрутили
  const near = useNear(box);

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

  // Обложка — на холст, как только блок близко (и навсегда — без движения или при экономии трафика)
  useEffect(() => {
    if (!near) return;
    const img = new Image();
    img.src = t.poster;
    poster.current = img;
    img.onload = () => drawRef.current();
  }, [t.poster, near]);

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

  // Ролик играет, пока блок на экране: каждый кадр — на холст, время — в монтажный лист (10 раз в секунду хватает)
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

  /** Нажали на кадр листа — ролик к моменту, где приём виден лучше всего (на паузе — подгружаем и показываем этот кадр) */
  const seek = (s: number) => {
    const v = video.current;
    if (!v) return;
    if (v.preload === "none") v.preload = "auto";
    v.currentTime = s;
    setNow(s);
    v.addEventListener("seeked", () => drawRef.current(), { once: true });
  };

  const active = t.steps.findIndex((s) => now >= s.start && now < s.end);
  const stamp = (s: number) => `0:${String(Math.floor(s)).padStart(2, "0")}`;

  return (
    <div ref={box} className="cshow">
      <Note className="inline-flex -rotate-2 items-center gap-2 text-rec">
        <span aria-hidden="true" className="rec-dot inline-block h-2.5 w-2.5 rounded-full bg-rec" />
        {t.badge}
      </Note>
      <h2 className={`mt-2 ${H2}`}>
        <Marked text={t.title} mark={t.mark} />
      </h2>
      <p className="mt-3 max-w-2xl text-[16px] leading-relaxed text-dim max-sm:text-pretty sm:text-[18px]">{t.lead}</p>

      <div className="mt-8 grid grid-cols-1 items-start gap-x-14 gap-y-10 md:mt-12 md:grid-cols-[minmax(0,280px)_minmax(0,1fr)] lg:grid-cols-[300px_minmax(0,1fr)]">
        {/* Ролик: переключатель вида и фото-рамка под скотчем */}
        <div className="mx-auto w-full max-w-[250px] sm:max-w-[280px] md:max-w-none">
          <div role="radiogroup" aria-label={t.modeLabel} className="cshow-toggle">
            <span className="cshow-toggle-thumb" style={{ transform: mode === "film" ? "translateX(100%)" : "none" }} aria-hidden="true" />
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

          <figure className="photo relative mt-6 -rotate-[1.5deg] rounded-[22px]">
            <span className="tape -top-3 left-1/2 -translate-x-1/2 rotate-2" aria-hidden="true" />
            <div className="relative aspect-[9/16] overflow-hidden rounded-[15px] bg-black">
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
            </div>
            <figcaption className="flex items-center justify-between gap-2 px-1.5 pt-2 font-mono text-[10px] uppercase leading-none tracking-wider text-[#5c5549]">
              <span>{mode === "film" ? t.slate.film : t.slate.raw}</span>
              <span aria-hidden="true">9:16</span>
            </figcaption>
          </figure>

          <div className="mt-4 flex items-start justify-center gap-1 text-pen">
            <HandArrow kind="down" className="h-9 w-5 shrink-0 rotate-[160deg]" />
            <Note className="mt-2 rotate-[-3deg] text-[21px]">{t.compare}</Note>
          </div>
        </div>

        {/* Монтажный лист: кадры в такт ролику */}
        <div className="min-w-0">
          <div className="cshow-sheet">
            <PaperClip className="absolute -top-5 right-10 h-16 w-6 rotate-[8deg]" />
            <div className="cshow-head" aria-hidden="true">
              <span>{t.sheet}</span>
              <span className="text-[#5c5549]">{t.sheetMeta}</span>
            </div>
            <div className="cshow-cols" aria-hidden="true">
              <span>{t.cols[0]}</span>
              <span>{t.cols[1]}</span>
            </div>
            <ol>
              {t.steps.map((s, i) => {
                const on = i === active;
                const done = active > i;
                const p = on ? Math.min(Math.max((now - s.start) / (s.end - s.start), 0), 1) : 0;
                return (
                  <li key={s.title}>
                    <button
                      type="button"
                      onClick={() => seek(s.at)}
                      aria-label={t.stepLabel(s.title)}
                      aria-current={on ? "step" : undefined}
                      className={`cshow-row ${on ? "is-on" : ""}`}
                    >
                      <span className="cshow-shot" style={{ rotate: `${TILT[i]}deg` }}>
                        <span
                          className="cshow-thumb"
                          style={{ backgroundImage: near ? `url(${t.shots})` : undefined, backgroundPosition: `${(i * 100) / 3}% 0` }}
                        />
                        {on && (
                          <svg viewBox="0 0 100 70" preserveAspectRatio="none" className="cshow-ring" aria-hidden="true">
                            <path d={RING} pathLength={1} stroke="#b89a00" strokeOpacity={0.45} strokeWidth={5} {...pen} />
                            <path d={RING} pathLength={1} stroke="var(--color-signal)" strokeOpacity={0.92} strokeWidth={4} {...pen} />
                          </svg>
                        )}
                        <span className="cshow-no">{String(i + 1).padStart(2, "0")}</span>
                      </span>
                      <span className="min-w-0 text-left">
                        <span className="cshow-time">
                          {stamp(s.start)}–{stamp(s.end)}
                        </span>
                        <span className="cshow-title">
                          <span className="cshow-hl" style={cssVars({ "--p": p })}>
                            {s.title}
                          </span>
                        </span>
                        <span className="cshow-text">{s.text}</span>
                      </span>
                      <span className="cshow-mark" aria-hidden="true">
                        {done && <HandCheck draw className="h-7 w-7 text-rec" />}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
            <div className="cshow-foot">
              <span>{t.editor}</span>
              <span className="pg-stamp pg-stamp-pen cshow-stamp" aria-hidden="true">
                <b>{t.stamp[0]}</b>
                <small>{t.stamp[1]}</small>
              </span>
            </div>
          </div>

          <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-3 md:mt-10">
            <Link href="/app" className={CTA}>
              {t.cta}
              <CtaIcon />
            </Link>
            <span className="max-w-[26ch] text-[13px] leading-snug text-faint">{t.note}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
