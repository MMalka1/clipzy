"use client";

import { useCallback, useId, useRef, useState } from "react";
import type landing from "@/i18n/dict/landing";
import { cssVars } from "@/lib/cssVars";
import { useReducedMotion } from "@/lib/useReducedMotion";
import DemoReel from "./DemoReel";
import { HandArrow, HandCheck, Note } from "./Hand";

// В reel-2 (и reel-2-en) склейка на вторую ведущую — на 8,8 с (нашли ffmpeg-детектором сцен)
const SWITCH_AT = 8.8;
// Когда отмечается t.checks[i]: кадр, переход на вторую ведущую, слова, водяной знак
const TICK_AT = [0.3, SWITCH_AT, 1.0, 1.8];
// Переход на вторую ведущую отмечается позже всех — показываем его последним, чтобы галочки шли по порядку
const ORDER = [0, 2, 3, 1];
// Петли восковым карандашом вокруг лиц, в пикселях исходника 960×540: [0] — правая ведущая, [1] — левая.
// Обводили «от руки»: чуть больше оборота против часовой, к концу петля расходится и не замыкается
const RINGS = [
  "M718 143C712 143 695 142 684 145C673 148 662 153 653 161C645 169 637 181 633 193C630 205 631 220 634 232C638 244 646 256 654 265C662 273 673 281 684 285C696 288 709 290 720 288C732 285 744 279 753 271C762 263 770 252 774 240C779 228 781 214 779 201C778 188 772 174 765 164C757 154 744 146 733 141C722 137 709 136 697 137C685 139 668 147 662 149",
  "M245 139C239 138 222 133 212 134C201 135 189 141 180 148C171 155 163 165 158 176C153 187 149 201 149 213C150 225 153 240 159 250C165 260 176 269 186 275C196 280 209 281 220 281C231 280 243 278 253 272C263 267 274 258 281 248C288 238 293 224 294 211C295 198 291 184 286 172C281 161 272 151 262 144C253 136 241 131 229 129C218 128 199 133 193 134",
];

/** Скоба степлера: серебряная проволока с бликом и крошечной тенью, по краям — ямки от ножек в бумаге */
function Staple({ className, delay = "0ms" }: { className: string; delay?: string }) {
  const id = `staple${useId().replace(/[^\w-]/g, "")}`; // в url(#…) годятся не все символы, что отдаёт useId
  return (
    <svg
      viewBox="0 0 28 9"
      data-reveal="staple"
      className={`excut-staple ${className}`}
      style={cssVars({ "--d": delay })}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f7f8fa" />
          <stop offset="0.45" stopColor="#c6cad1" />
          <stop offset="1" stopColor="#7e848d" />
        </linearGradient>
      </defs>
      <ellipse cx="2.6" cy="5" rx="1.6" ry="1.2" fill="rgba(60,42,15,0.38)" />
      <ellipse cx="25.4" cy="5" rx="1.6" ry="1.2" fill="rgba(60,42,15,0.38)" />
      <rect x="1.6" y="4.4" width="24.8" height="3.4" rx="1.7" fill="rgba(45,30,8,0.16)" />
      <rect x="1.8" y="3.5" width="24.4" height="3.1" rx="1.55" fill="rgba(45,30,8,0.3)" />
      <rect x="1.8" y="2.4" width="24.4" height="3.1" rx="1.55" fill={`url(#${id})`} />
      <path d="M3.6 3.1H24.4" stroke="#fff" strokeOpacity={0.85} strokeWidth={0.6} strokeLinecap="round" />
      <rect x="8.5" y="2.7" width="4.5" height="1" rx="0.5" fill="#fff" />
    </svg>
  );
}

/**
 * «Было → стало» вживую: жёлтая рамка 9:16 стоит на той ведущей, которую сейчас показывает настоящий рилс,
 * и переезжает ровно в момент склейки. Галочки отмечаются по мере того, как ролик до них доходит.
 * Пока ролик не заиграл (нет JS, reduced-motion, браузер запретил автозапуск) — статичный кадр:
 * рамка на правой ведущей, как на обложке, все галочки на месте.
 */
export default function ExampleCut({
  reel,
  t,
}: {
  reel: { src: string; poster: string };
  t: (typeof landing)["ru"]["example"];
}) {
  const motionOk = !useReducedMotion();
  const [started, setStarted] = useState(false);
  const [host, setHost] = useState<0 | 1>(0); // 0 — правая ведущая (начало ролика), 1 — левая
  const [cuts, setCuts] = useState(0); // сколько настоящих склеек случилось — для вспышки и толчка
  const [done, setDone] = useState(0); // битовая маска отмеченных пунктов, только растёт
  const hostRef = useRef<0 | 1>(0);
  const live = motionOk && started;

  const onTime = useCallback((time: number) => {
    setStarted(true); // то же значение каждый кадр — React не перерисовывает
    const h = time >= SWITCH_AT ? 1 : 0;
    if (h !== hostRef.current) {
      hostRef.current = h;
      setHost(h);
      setCuts((c) => c + 1);
    }
    setDone((m) => TICK_AT.reduce((acc, at, i) => (time >= at ? acc | (1 << i) : acc), m));
  }, []);

  const on = (i: number) => !live || ((done >> i) & 1) === 1;

  return (
    <div className="excut" data-live={live || undefined} data-host={live ? host : 0} data-cut={live && cuts > 0 ? cuts % 2 : undefined}>
      <div className="mt-8 grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] items-center gap-4 md:mt-12 md:grid-cols-[1.35fr_auto_1fr] md:gap-10">
        <figure className="mx-auto w-full max-w-[440px] -rotate-2">
          {/* место под подсказку держим всегда — чтобы ничего не прыгало */}
          <Note className="mb-2 block -rotate-1 text-center text-[16px] text-rec sm:text-[20px]" style={{ visibility: live ? "visible" : "hidden" }}>
            {t.watch}
          </Note>
          <div className="photo relative">
            {/* снимок пришпилен к столу двумя скобами степлера — вместо скотча */}
            <Staple className="left-[13%] -rotate-[4deg]" />
            <Staple className="right-[15%] rotate-[3deg]" delay="110ms" />
            <div className="excut-frame">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/demo/source.jpg" alt={t.sourceAlt} loading="lazy" decoding="async" className="aspect-video w-full object-cover" />
              <div className="excut-crop" aria-hidden="true">
                <b className="dymo">{t.cropTag}</b>
                {live && cuts > 0 && <i key={cuts} className="excut-flash" />}
              </div>
              <span
                className="excut-face"
                data-face="0"
                data-label={t.face}
                style={{ left: "68.5%", top: "28%", width: "10%", height: "20%" }}
                aria-hidden="true"
              />
              <span
                className="excut-face"
                data-face="1"
                data-label={t.face}
                style={{ left: "20%", top: "27%", width: "10%", height: "20%" }}
                aria-hidden="true"
              />
              {/* Жёлтый восковой карандаш обводит лицо, которое выбрал движок. Рисуется, когда пример доехал
                  до экрана, и заново — когда рамка переезжает на другую ведущую (paper-example.css) */}
              <svg data-reveal="ink" className="excut-ink" viewBox="0 0 960 540" aria-hidden="true">
                {RINGS.map((d, i) => (
                  <g key={i} className="excut-mark" data-face={i}>
                    <path className="ink-edge" d={d} pathLength={1} />
                    <path className="ink" d={d} pathLength={1} />
                    <path className="ink-sheen" d={d} pathLength={1} />
                  </g>
                ))}
              </svg>
            </div>
          </div>
          {/* подписи «было / стало» — наклейки с этикет-пистолета, как на коробках с плёнкой */}
          <figcaption className="mt-4 text-center">
            <span className="dymo -rotate-1">{t.before}</span>
          </figcaption>
        </figure>

        <div data-reveal="up" style={cssVars({ "--d": "200ms" })} className="hidden md:block">
          <HandArrow kind="curve" draw className="mx-auto h-12 w-24 rotate-90 text-fg md:rotate-0" />
        </div>

        <figure className="excut-reel mx-auto w-full max-w-[250px] rotate-2">
          <DemoReel {...reel} lazy label={t.reelLabel} onTime={motionOk ? onTime : undefined} />
          <figcaption className="mt-4 text-center">
            <span className="dymo rotate-1">{t.after}</span>
          </figcaption>
        </figure>
      </div>

      <ul className="excut-checks mx-auto mt-8 grid max-w-3xl grid-cols-1 gap-x-10 gap-y-2.5 text-[15px] sm:grid-cols-2 sm:gap-y-3 sm:text-[16px] md:mt-12">
        {ORDER.map((i) => (
          <li key={i} className="flex gap-3" data-on={on(i) || undefined}>
            <HandCheck className="mt-0.5 h-5 w-5 shrink-0 text-fg" />
            {/* маркер — на строчном span: так он идёт под словами на каждой строке, а не полосой под блоком */}
            <span>
              <span className="excut-hl">{t.checks[i]}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
