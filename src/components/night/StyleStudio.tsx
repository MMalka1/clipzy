"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, Dices } from "lucide-react";
import ColorSwatches from "@/components/ColorSwatches";
import { useLocale } from "@/i18n/client";
import captions, { localizeColors } from "@/i18n/dict/captions";
import landing from "@/i18n/dict/landing";
import night from "@/i18n/dict/night";
import { ACCENTS, CAPTION_STYLES, type CaptionStyleId, captionVars, wordState } from "@/lib/captions";
import { useReducedMotion } from "@/lib/useReducedMotion";
import { useTicker } from "@/lib/useTicker";
import AutoVideo from "./AutoVideo";

/** Какая фраза сейчас на экране и какое слово в ней активно. */
function frameAt(phrases: string[][], pos: number) {
  let acc = 0;
  for (const p of phrases) {
    if (pos < acc + p.length) return { phrase: p, active: pos - acc };
    acc += p.length;
  }
  return { phrase: phrases[0], active: 0 };
}

// Экскурсия по самым непохожим стилям, пока посетитель ничего не трогал
const TOUR: CaptionStyleId[] = [
  "beat", "box", "highlight", "neon", "comic", "news", "typewriter", "marker", "extrude", "mrbeast", "gradient", "sketch", "glass", "pop",
];

/**
 * Примерка стилей на тёмной главной: живой ролик в телефоне, слева — все стили (каждый написан сам собой),
 * справа — цвет подсветки. Пока ничего не трогали, стили листаются сами; первое касание останавливает показ
 * на том, что сейчас на экране. Смена стиля — со вспышкой-склейкой, как в монтаже.
 */
export default function StyleStudio() {
  const locale = useLocale();
  const t = landing[locale].playground;
  const n = night[locale].studio;
  const names = captions[locale];
  const [style, setStyle] = useState<CaptionStyleId>("beat");
  const [accent, setAccent] = useState<string | null>(null);
  const [auto, setAuto] = useState(true);
  const [inView, setInView] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setInView(e.isIntersecting), { threshold: 0.25 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const calm = useReducedMotion();
  const touring = auto && !calm;
  const tour = useTicker(1700, touring && inView);
  const shown: CaptionStyleId = touring ? TOUR[tour % TOUR.length] : style;
  const vars = captionVars(accent, null);
  const tick = useTicker(420, inView);
  const total = t.phrases.reduce((sum, p) => sum + p.length, 0);
  const { phrase, active } = frameAt(t.phrases, tick % total);

  const stopTour = () => {
    if (touring) {
      setStyle(shown);
      setAuto(false);
    }
  };

  function surprise() {
    const others = CAPTION_STYLES.filter((s) => s.id !== shown);
    const colors = ACCENTS.filter((a) => a.value !== accent);
    setStyle(others[Math.floor(Math.random() * others.length)].id);
    setAccent(colors[Math.floor(Math.random() * colors.length)].value);
    setAuto(false);
  }

  const index = CAPTION_STYLES.findIndex((s) => s.id === shown);

  return (
    <div
      ref={box}
      className="n-studio"
      onPointerDownCapture={(e) => e.pointerType !== "touch" && stopTour()}
      onClickCapture={stopTour}
      onKeyDownCapture={stopTour}
    >
      {/* Телефон с живым роликом: субтитры меняются сразу */}
      <div className="n-studio-stage" data-spot>
        <div className="n-phone">
          <AutoVideo src="/demo/loop.mp4" poster="/demo/loop.jpg" label={t.videoLabel} className="h-full w-full object-cover" />
          <span key={shown + (accent ?? "")} className="n-phone-flash" aria-hidden="true" />
          <div
            key={`c${shown}${accent ?? ""}`}
            className={`cap cap-${shown} cap-enter n-phone-cap`}
            style={vars}
            aria-live="off"
          >
            {phrase.map((w, i) => (
              <span key={i} className={wordState(i, active)}>
                {w}
              </span>
            ))}
          </div>
        </div>
        <p className="n-studio-now">
          <span>{n.now}</span>
          <b>{names.styles[shown]}</b>
          <span className="tabular-nums">
            {String(index + 1).padStart(2, "0")}/{CAPTION_STYLES.length}
          </span>
        </p>
      </div>

      {/* Все стили: каждый написан сам собой */}
      <div className="n-studio-styles">
        <p className="n-studio-label">
          {t.styleNote}
          <span className="n-studio-auto" style={{ opacity: touring ? 1 : 0 }} aria-hidden="true">
            {t.autoHint}
          </span>
        </p>
        <div role="radiogroup" aria-label={t.styleAria} className="n-style-grid">
          {CAPTION_STYLES.map((s) => {
            const on = s.id === shown;
            return (
              <button
                key={s.id}
                type="button"
                role="radio"
                aria-checked={!touring && s.id === style}
                aria-label={names.styles[s.id]}
                onClick={() => {
                  setStyle(s.id);
                  setAuto(false);
                }}
                className={`n-style ${on ? "is-on" : ""}`}
              >
                <span className={`cap cap-${s.id} pointer-events-none`} style={vars} aria-hidden="true">
                  <span className="cap-w on">{names.styles[s.id]}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Цвет подсветки и «удиви меня» */}
      <div className="n-studio-side">
        <p className="n-studio-label">{t.colorNote}</p>
        <ColorSwatches label={t.colorAria} options={localizeColors(ACCENTS, names.accents)} value={accent} onChange={setAccent} />
        <button type="button" onClick={surprise} className="n-btn n-btn-ghost group mt-6">
          <Dices className="h-4 w-4 transition-transform duration-300 group-hover:rotate-[24deg]" aria-hidden="true" />
          {t.surprise}
        </button>
        <p className="mt-8 max-w-xs text-[15px] leading-relaxed text-dim">{t.hint}</p>
        <Link href="/app" className="n-btn mt-6">
          {t.cta}
          <ArrowRight className="n-btn-arrow h-4 w-4" aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}
