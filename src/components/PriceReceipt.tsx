import type landing from "@/i18n/dict/landing";
import { cssVars } from "@/lib/cssVars";
import { Note } from "./Hand";
import { Sticker } from "./Logo";

type T = (typeof landing)["ru"]["pricing"];

/** Металл проволочных ручек: тёмный край, светлое тело, блик сверху-слева */
const WIRE = [
  { stroke: "#5d6168", width: 2.8 },
  { stroke: "#c9cdd3", width: 2 },
  { stroke: "#fbfcfd", width: 0.7, dx: -0.35 },
];
// Ручки сужаются к хвату, как у настоящего зажима; задняя — короче и видна только над корпусом
const BACK_HANDLE = "M21.5 32 L27 8.5 Q27.6 6 30.2 6 L49.8 6 Q52.4 6 53 8.5 L58.5 32";
const FRONT_HANDLE = "M11.5 58.5 C11.5 55.5 14 54.6 14.8 52 L23 15.5 Q23.6 13 26.2 13 L53.8 13 Q56.4 13 57 15.5 L65.2 52 C66 54.6 68.5 55.5 68.5 58.5";
const BODY = "M8.5 60 L15 31.8 Q15.4 30 17.2 30 L62.8 30 Q64.6 30 65 31.8 L71.5 60 Z";

function Wire({ d }: { d: string }) {
  return WIRE.map((w) => (
    <path
      key={w.stroke}
      d={d}
      stroke={w.stroke}
      strokeWidth={w.width}
      strokeLinecap="round"
      strokeLinejoin="round"
      transform={w.dx ? `translate(${w.dx} ${w.dx})` : undefined}
    />
  ));
}

/**
 * Чёрный канцелярский зажим держит чек с копией за верх. Ручки отогнуты назад — серебряная проволока.
 * Тени нарисованы сдвинутыми копиями формы с прозрачностью: без filter, рисуется один раз.
 */
function BinderClip() {
  return (
    <svg viewBox="0 0 80 64" className="binder" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="rcpt-binder-body" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#4a4c52" />
          <stop offset="0.2" stopColor="#25262a" />
          <stop offset="1" stopColor="#0b0b0d" />
        </linearGradient>
        <linearGradient id="rcpt-binder-tube" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#050506" />
          <stop offset="0.42" stopColor="#5a5d63" />
          <stop offset="0.62" stopColor="#26272b" />
          <stop offset="1" stopColor="#050506" />
        </linearGradient>
      </defs>
      {/* тень на бумаге: мягкая (шире и бледнее) и плотная у самого зажима */}
      <path d={BODY} fill="rgba(45,30,10,.08)" transform="translate(3.6 4.4)" />
      <path d={BODY} fill="rgba(45,30,10,.2)" transform="translate(1.8 2.4)" />
      <path d={BACK_HANDLE} stroke="rgba(45,30,10,.14)" strokeWidth={2.4} transform="translate(2.6 3.2)" />
      <path d={FRONT_HANDLE} stroke="rgba(45,30,10,.16)" strokeWidth={2.4} transform="translate(2.6 3.2)" />
      {/* задняя ручка — за корпусом */}
      <g opacity={0.85}>
        <Wire d={BACK_HANDLE} />
      </g>
      <path d={BODY} fill="url(#rcpt-binder-body)" />
      {/* блик по верхней грани и косой отсвет на гранёной стали */}
      <path d="M16.6 31.4 H63.4" stroke="rgba(255,255,255,.38)" strokeWidth={0.7} strokeLinecap="round" />
      <path d="M18 32 L28 32 L22.5 56 L13.5 56 Z" fill="rgba(255,255,255,.07)" />
      {/* скрученный край губок, на нём держатся ручки */}
      <rect x={7} y={55.8} width={66} height={6} rx={3} fill="url(#rcpt-binder-tube)" />
      <path d="M10.5 57.6 H69.5" stroke="rgba(255,255,255,.42)" strokeWidth={0.6} strokeLinecap="round" />
      <Wire d={FRONT_HANDLE} />
    </svg>
  );
}

/**
 * Розовая копия под копирку: лежит под чеком, зажата тем же зажимом и выглядывает под своим углом.
 * Видны край с «КОПИЯ» и начала бледных отпечатанных строк — остальное под чеком.
 */
function CarbonCopy({ label, lines }: { label: string; lines: string[] }) {
  return (
    <div className="receipt-copy" aria-hidden="true">
      <span className="receipt-copy-label">{label}</span>
      <span className="receipt-copy-lines">
        {lines.map((l) => (
          <span key={l}>{l}</span>
        ))}
      </span>
    </div>
  );
}

/** Штамп. ghost — второй, бледный оттиск со сдвигом: штамп чуть качнулся при ударе */
function Stamp({ lines, ghost = false }: { lines: readonly [string, string, string]; ghost?: boolean }) {
  return (
    <div className={ghost ? "stamp stamp-ghost" : "stamp"} aria-hidden="true">
      <small>{lines[0]}</small>
      <b>{lines[1]}</b>
      <small>{lines[2]}</small>
    </div>
  );
}

/**
 * Прайс чеком: при появлении «печатается» сверху вниз, точки-заполнители дорисовываются по строке,
 * и на чек падает штамп «доступ на 30 дней · без автосписаний». Цена — сумма, срок оплаты — мелко рядом.
 * Чек с розовой копией держит чёрный зажим; на наведении пара чуть покачивается на зажиме.
 * Без JS и с reduced-motion — готовый чек со штампом.
 */
export default function PriceReceipt({ t }: { t: T }) {
  // Надписи на копии — на языке словаря: у русского прайса в шапке кириллица
  const ru = /[а-яё]/i.test(t.receipt.head);
  return (
    <div className="receipt-stack relative mx-auto mt-12 max-w-[480px]">
      <CarbonCopy
        label={ru ? "копия" : "copy"}
        lines={t.plans.map((p) => `${p.name.toUpperCase()} ·········· ${p.price}`)}
      />
      <div className="receipt relative" data-reveal="print">
        <div className="flex items-center justify-between gap-4">
          <Sticker className="h-6" />
          <span className="font-mono text-[11px] uppercase tracking-wider text-dim">{t.receipt.head}</span>
        </div>
        <div className="mt-4 border-t-2 border-dashed border-line-strong" />
        <ul className="mt-5 space-y-6">
          {t.plans.map((p, i) => (
            <li key={p.name}>
              <div className="flex items-baseline gap-3">
                <span className="text-[19px] font-bold">{p.name}</span>
                <span className="leader" style={cssVars({ "--i": i })} aria-hidden="true" />
                <span className="whitespace-nowrap font-mono tabular-nums">
                  <span className={`text-[16px] font-bold sm:text-[18px] ${p.featured ? "marker" : p.name === "Studio" ? "marker marker-lime" : ""}`}>
                    {p.price}
                  </span>
                  {p.per && <span className="ml-1 text-[12px] text-dim sm:text-[13px]">{p.per}</span>}
                </span>
              </div>
              {/* Цена в день: 990 ₽ разом пугает больше, чем 33 ₽ в день, — а сумма та же */}
              {p.perDay && <p className="mt-0.5 font-mono text-[12px] font-semibold text-fg">{p.perDay}</p>}
              <p className="mt-1 text-[15px] text-dim">{p.note}</p>
              {p.featured && <Note className="mt-1 block -rotate-1 text-[20px] text-rec">{t.proNote}</Note>}
              <span
                className={`mt-1.5 inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider ${
                  p.now ? "text-rec" : "text-faint"
                }`}
              >
                {p.now && <span className="rec-dot h-1.5 w-1.5 rounded-full bg-rec" aria-hidden="true" />}
                {p.status}
              </span>
            </li>
          ))}
        </ul>
        <div className="mt-6 border-t-2 border-dashed border-line-strong" />
        <p className="mt-4 font-mono text-[13px] leading-relaxed text-dim">
          {t.receipt.foot.map((l) => (
            <span key={l} className="block">
              {l}
            </span>
          ))}
        </p>
        <div className="barcode mt-4" aria-hidden="true" />
        <Stamp lines={t.receipt.stamp} ghost />
        <Stamp lines={t.receipt.stamp} />
      </div>
      <BinderClip />
    </div>
  );
}
