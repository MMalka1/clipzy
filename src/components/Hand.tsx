import type { CSSProperties } from "react";

/** Рисунки «от руки»: стрелки и галочки — неровные, как маркером по бумаге.
 *  draw — линия рисуется при появлении, write — пометка «пишется» слева направо (только без reduced-motion). */

const ARROWS = {
  // вниз-влево, с петелькой
  loop: "M88 6 C 70 10, 58 24, 66 36 C 72 45, 86 40, 80 30 C 72 18, 44 26, 30 48 C 22 60, 18 70, 16 84",
  // плавная дуга вправо
  curve: "M6 40 C 30 8, 70 6, 102 30",
  // короткая вниз
  down: "M20 4 C 26 22, 24 40, 14 58",
} as const;

const HEADS = {
  loop: "M6 74 L16 86 L27 76",
  // усики — симметрично направлению конца дуги (вниз-вправо), иначе наконечник смотрит «мимо»
  curve: "M94.5 14.5 L102 30 L85 28.5",
  down: "M6 46 L13 60 L26 52",
} as const;

const stroke = { stroke: "currentColor", strokeWidth: 2.6, strokeLinecap: "round", strokeLinejoin: "round" } as const;

export function HandArrow({
  kind = "curve",
  className = "",
  color = "currentColor",
  draw = false,
  style,
}: {
  kind?: keyof typeof ARROWS;
  className?: string;
  color?: string;
  draw?: boolean;
  style?: CSSProperties;
}) {
  const box = kind === "loop" ? "0 0 100 92" : kind === "down" ? "0 0 36 64" : "0 0 110 50";
  return (
    <svg
      viewBox={box}
      className={`${draw ? "hand-draw " : ""}${color === "currentColor" && !INKED.test(className) ? "text-pen " : ""}${className}`}
      style={style}
      fill="none"
      aria-hidden="true"
    >
      <path d={ARROWS[kind]} pathLength={1} {...stroke} stroke={color} />
      <path d={HEADS[kind]} pathLength={1} {...stroke} stroke={color} />
    </svg>
  );
}

export function HandCheck({
  className = "h-5 w-5",
  draw = false,
  style,
}: {
  className?: string;
  draw?: boolean;
  style?: CSSProperties;
}) {
  return (
    <svg viewBox="0 0 24 24" className={`${draw ? "hand-draw " : ""}${className}`} style={style} fill="none" aria-hidden="true">
      <path d="M3.5 13.2 C 5.5 14.6, 7.4 16.8, 9 19.4 C 11.8 12.6, 15.6 7.4, 21 3.8" pathLength={1} {...stroke} />
    </svg>
  );
}

/** Плюсик от руки (раскрыть ответ в вопросах). */
export function HandPlus({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" className={className} fill="none" aria-hidden="true">
      <path d="M10 3 C 10.4 8, 9.6 12, 10 17" pathLength={1} {...stroke} strokeWidth={2.4} />
      <path d="M3 10.4 C 8 9.8, 12 10.2, 17 9.6" pathLength={1} {...stroke} strokeWidth={2.4} />
    </svg>
  );
}

/** Росчерк под подписью. */
export function HandLine({
  className = "h-3 w-40",
  draw = false,
  style,
}: {
  className?: string;
  draw?: boolean;
  style?: CSSProperties;
}) {
  return (
    <svg viewBox="0 0 180 12" className={`${draw ? "hand-draw " : ""}${className}`} style={style} fill="none" aria-hidden="true">
      <path d="M2 8 C 30 2, 60 12, 90 6 S 150 4, 178 8" pathLength={1} {...stroke} strokeWidth={2.4} />
    </svg>
  );
}

/** Скрепка цвета электрик (clip — это и есть скрепка): держит записку за верхний край */
export function PaperClip({ className = "h-16 w-6", style }: { className?: string; style?: CSSProperties }) {
  const wire = "M9 26 V60 A5 5 0 0 0 19 60 V13 A7.5 7.5 0 0 0 4 13 V64 A10 10 0 0 0 24 64 V30";
  return (
    <svg viewBox="0 0 28 80" className={className} style={style} fill="none" aria-hidden="true">
      <path d={wire} stroke="#1c3fc4" strokeWidth={3.4} strokeLinecap="round" strokeLinejoin="round" transform="translate(0.6 1)" opacity={0.35} />
      <path d={wire} stroke="var(--color-electric)" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" />
      <path d={wire} stroke="#fff" strokeOpacity={0.45} strokeWidth={0.8} strokeLinecap="round" transform="translate(-0.5 -0.4)" />
    </svg>
  );
}

/** У пометки свой цвет (красная ручка, приглушённый, на тёмном) — иначе пишем чернилами */
const INKED = /(^|\s)text-(rec|dim|faint|fg|signal|white|pen|milk|ash|lime|electric|\[#)/;

/** Рукописная пометка: по умолчанию — чернилами, как синей перьевой ручкой */
export function Note({
  children,
  className = "",
  write = false,
  style,
}: {
  children: React.ReactNode;
  className?: string;
  write?: boolean;
  style?: CSSProperties;
}) {
  return (
    <span
      className={`font-hand text-[22px] leading-tight ${write ? "note-write " : ""}${INKED.test(className) ? "" : "text-pen "}${className}`}
      style={style}
    >
      {children}
    </span>
  );
}
