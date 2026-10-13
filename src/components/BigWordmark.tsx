"use client";

import { useLayoutEffect, useRef } from "react";
import { cssVars } from "@/lib/cssVars";

/**
 * Подпись внизу подвала: огромное «clipzy», склеенное как письмо из вырезанных букв. Каждая буква — из своей
 * бумаги: крафт, газета, калька, тетрадь в клетку и два жёлтых листа («zy» — жёлтая часть логотипа).
 * Точка над «i» — жёлтый треугольник «play», как в логотипе. Чистая декорация: настоящий логотип — выше в подвале.
 *
 * Геометрия считается здесь, а не на глаз в CSS: у каждой буквы известны границы «чернил» (Unbounded 800,
 * замер canvas measureText), вокруг — поля бумаги. Из них — размер клочка, место буквы на нём и сдвиг,
 * при котором все буквы стоят на одной базовой линии. Всё в em: коллаж масштабируется одним font-size.
 *
 * Движение (paper-brand.css): въехал в экран — буквы по одной падают и прихлопываются к графиту, потом
 * наклеивается скотч. Что видно уже при загрузке — сразу лежит, без анимации (иначе мигнёт).
 * С reduced-motion не делает ничего — статичный кадр.
 */

type Stock = "kraft" | "news" | "trace" | "grid" | "sun" | "dots";

type Piece = {
  ch: string;
  stock: Stock;
  /** «i» без точки: штамб «l», срезанный по высоте строчных (у «ı» в Unbounded на макушке выемка), точка — треугольник */
  stem?: boolean;
  /** чернила буквы в 1/1000 em от «пера»: [левый край, правый край, вверх от базовой линии, вниз] */
  ink: [number, number, number, number];
  /** поля бумаги вокруг чернил: [сверху, справа, снизу, слева] — в той же 1/1000 em */
  pad: [number, number, number, number];
  /** форма вырезки — срезы ножницами, все вершины в полях, буква не задета */
  cut: string;
  /** наклон, °; сдвиг по вертикали, em; зазор слева, 1/1000 em (минус — внахлёст) */
  r: number;
  y: number;
  gap: number;
  /** наклон при наведении: буква приподнимается и чуть доворачивается */
  hr: number;
  /** один кусок скотча (а остальные просто приклеены): где его центр на клочке и под каким углом */
  tape?: { x: string; y: string; r: number };
};

// Базовая линия при line-height: 1 — половина «лишней» высоты шрифта уходит вверх:
// (1000 − (995 + 245)) / 2 + 995 = 875 от верха строки (ascent/descent шрифта — 995/245)
const BASELINE = 875;
// Треугольник-точка над «i»: шириной со штамб буквы, с зазором над ним, как в логотипе
const DOT = { w: 234, h: 230, gap: 60 };

const PIECES: Piece[] = [
  {
    ch: "c",
    stock: "kraft",
    ink: [16, 766, 594, 16],
    pad: [110, 95, 100, 105],
    cut: "polygon(2% 6%, 47% 0%, 52% 3.5%, 98% 1%, 100% 58%, 96% 100%, 4% 97%, 0% 41%)",
    r: -4,
    y: 0.02,
    gap: 0,
    hr: 2,
    tape: { x: "6%", y: "6%", r: -38 },
  },
  {
    ch: "l",
    stock: "news",
    ink: [47, 281, 781, 0],
    pad: [100, 110, 95, 100],
    cut: "polygon(7% 0%, 100% 3%, 94% 52%, 99% 100%, 0% 97%, 4% 48%)",
    r: 3,
    y: -0.04,
    gap: 22,
    hr: -2,
  },
  {
    ch: "l",
    stock: "trace",
    stem: true,
    ink: [47, 281, 594 + DOT.gap + DOT.h, 0],
    pad: [80, 120, 90, 110],
    cut: "polygon(0% 2%, 92% 0%, 100% 34%, 97% 100%, 5% 98%, 2% 61%)",
    r: -2,
    y: 0.03,
    gap: -46, // калька заходит на газету — сквозь неё видно строчки: так ясно, что она прозрачная
    hr: 2.5,
    tape: { x: "52%", y: "98%", r: -4 },
  },
  {
    ch: "p",
    stock: "grid",
    ink: [47, 797, 594, 172],
    pad: [100, 100, 90, 95],
    cut: "polygon(3% 4%, 100% 0%, 98% 46%, 100% 96%, 58% 100%, 55% 96.5%, 0% 99%, 2% 50%)",
    r: 2.5,
    y: -0.02,
    gap: 30,
    hr: -1.5,
  },
  {
    ch: "z",
    stock: "sun",
    ink: [31, 672, 578, 0],
    pad: [105, 100, 110, 95],
    cut: "polygon(0% 0%, 64% 3%, 100% 0%, 97% 100%, 30% 96%, 1% 100%)",
    r: -3.5,
    y: 0.05,
    gap: 16,
    hr: 2,
  },
  {
    ch: "y",
    stock: "dots",
    ink: [0, 813, 578, 188],
    pad: [95, 85, 85, 90],
    cut: "polygon(4% 2%, 98% 0%, 100% 70%, 95% 100%, 0% 95%, 3% 40%)",
    r: 4,
    y: -0.03,
    gap: -18,
    hr: -2.5,
    tape: { x: "88%", y: "90%", r: -30 },
  },
];

const em = (units: number) => `${+(units / 1000).toFixed(3)}em`;

// Расстояние от верха клочка до базовой линии; по самому высокому выравниваем остальные
const toBaseline = (p: Piece) => p.pad[0] + p.ink[2];
const LINE = Math.max(...PIECES.map(toBaseline));

/**
 * intro: "scroll" — буквы падают, когда коллаж въехал в экран (подвал); "mount" — сразу при показе (экран
 * загрузки редактора: он и так на виду). lift — над окном несут файл: буквы привстают по одной, ждут видео.
 * className — размер и отступы (font-size задаёт масштаб всего коллажа)
 */
export default function BigWordmark({
  intro = "scroll",
  lift = false,
  className = "",
}: {
  intro?: "scroll" | "mount";
  lift?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || intro === "mount" || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const r = el.getBoundingClientRect();
    if (r.top < innerHeight && r.bottom > 0) return; // уже на экране — просто лежит
    el.dataset.armed = ""; // до показа буквы прячем (стили — только без reduced-motion)
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        delete el.dataset.armed;
        el.dataset.drop = "";
        io.disconnect();
      },
      { threshold: 0.3 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [intro]);

  return (
    <div
      ref={ref}
      className={`bw font-logo font-extrabold ${className}`}
      // «mount»: падение — сразу в разметке, CSS-анимация с backwards прячет буквы до их очереди (без мигания)
      data-drop={intro === "mount" ? "" : undefined}
      data-lift={lift ? "" : undefined}
      aria-hidden="true"
    >
      {PIECES.map((p, i) => {
        const [x0, x1, asc, desc] = p.ink;
        const [pt, pr, pb, pl] = p.pad;
        return (
          <span
            key={p.stock}
            className={`bw-l bw-${p.stock}`}
            style={cssVars({
              "--i": i,
              "--w": em(x1 - x0 + pl + pr),
              "--h": em(asc + desc + pt + pb),
              "--mt": em(LINE - toBaseline(p)),
              "--ml": em(p.gap),
              "--gx": em(pl - x0),
              "--gy": em(toBaseline(p) - BASELINE),
              "--cut": p.cut,
              "--r": `${p.r}deg`,
              "--hr": `${p.hr}deg`,
              "--y": `${p.y}em`,
            })}
          >
            <span className="bw-p">
              <span className={p.stem ? "bw-g bw-stem" : "bw-g"}>{p.ch}</span>
            </span>
            {p.stem && (
              <span
                className="bw-dot"
                style={cssVars({ "--dx": em(pl), "--dy": em(pt), "--dw": em(DOT.w), "--dh": em(DOT.h) })}
              />
            )}
            {p.tape && (
              <i className="tape bw-tape" style={cssVars({ "--tx": p.tape.x, "--ty": p.tape.y, "--tr": `${p.tape.r}deg` })} />
            )}
          </span>
        );
      })}
    </div>
  );
}
