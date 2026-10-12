import type { Locale } from "@/i18n/config";
import { ICON_Z } from "./brand-paths";

const TEXT: Record<Locale, { post: string; ring: string }> = {
  ru: { post: "ПОЧТА CLIPZY", ring: "ЭФИР · 2026" },
  en: { post: "CLIPZY POST", ring: "ON AIR · 2026" },
};

// Штемпель: кольцо с текстом по дуге и волны гашения вправо — через марку
const CX = 30;
const CY = 30;
const RING_R = 19.6;
const WAVES = [19, 25.5, 32, 38.5].map((y) => {
  let d = `M56 ${y} Q58.75 ${y - 1.9} 61.5 ${y}`;
  for (let x = 67; x <= 112; x += 5.5) d += ` T${x} ${y}`;
  return d;
});

/**
 * Буквы по дуге — каждая своим <text> с поворотом: без textPath и id, которые пришлось бы делать
 * уникальными на странице. Шаг по углу — из ширины моноширинной буквы.
 */
function Arc({ text }: { text: string }) {
  const step = (5.1 / RING_R) * (180 / Math.PI);
  const chars = [...text];
  return chars.map((ch, i) => {
    const a = -90 + (i - (chars.length - 1) / 2) * step;
    const r = (a * Math.PI) / 180;
    const x = CX + RING_R * Math.cos(r);
    const y = CY + RING_R * Math.sin(r);
    return (
      <text
        key={i}
        x={x.toFixed(2)}
        y={y.toFixed(2)}
        transform={`rotate(${(a + 90).toFixed(1)} ${x.toFixed(2)} ${y.toFixed(2)})`}
        textAnchor="middle"
        dominantBaseline="central"
      >
        {ch}
      </text>
    );
  });
}

/**
 * Почтовая марка на записке автора: жёлтое поле с Z-«плей» из логотипа, номинал «9:16», мелко «почта clipzy».
 * Зубцы — маской (дырочки по краю), тень — drop-shadow на маленьком элементе. Сверху — чернильный штемпель
 * гашения: кольцо «эфир · 2026» и волны, заходит на край марки. Всё декоративное — aria-hidden.
 */
export default function PostStamp({ locale, className = "" }: { locale: Locale; className?: string }) {
  const t = TEXT[locale];
  const k = 27 / ICON_Z.side;
  return (
    <span className={`post ${className}`} aria-hidden="true">
      <span className="post-stamp">
        <span className="post-paper">
          <svg viewBox="0 0 54 66" className="block h-full w-full">
            <rect x={2.5} y={2.5} width={49} height={61} fill="var(--color-signal)" />
            <rect x={4.6} y={4.6} width={44.8} height={56.8} fill="none" stroke="#0b0b0b" strokeOpacity={0.45} strokeWidth={0.5} />
            <text x={45.6} y={12.6} textAnchor="end" className="font-logo" fontSize={7.6} fontWeight={800} fill="#0b0b0b">
              9:16
            </text>
            <path
              d={ICON_Z.d}
              fill="#0b0b0b"
              fillRule="evenodd"
              transform={`translate(${(27 - ICON_Z.cx * k).toFixed(2)} ${(33.5 - ICON_Z.cy * k).toFixed(2)}) scale(${k.toFixed(4)})`}
            />
            <text x={27} y={57.6} textAnchor="middle" className="font-mono" fontSize={4.3} fontWeight={700} letterSpacing={0.3} fill="#0b0b0b">
              {t.post}
            </text>
          </svg>
        </span>
      </span>
      <svg viewBox="0 0 120 60" className="post-mark" fill="none" stroke="currentColor">
        <circle cx={CX} cy={CY} r={25} strokeWidth={1.6} />
        <circle cx={CX} cy={CY} r={14.4} strokeWidth={1} />
        <g fill="currentColor" stroke="none" className="font-mono" fontSize={6} fontWeight={700}>
          <Arc text={t.ring} />
        </g>
        {/* в центре — «плей», внизу кольца — три точки, как звёздочки на настоящем штемпеле */}
        <path d="M26.6 24.6 L35.4 30 L26.6 35.4 Z" fill="currentColor" stroke="none" />
        <g fill="currentColor" stroke="none">
          <circle cx={24} cy={46.4} r={0.9} />
          <circle cx={30} cy={47.6} r={0.9} />
          <circle cx={36} cy={46.4} r={0.9} />
        </g>
        {WAVES.map((d) => (
          <path key={d} d={d} strokeWidth={1.3} strokeLinecap="round" />
        ))}
      </svg>
    </span>
  );
}
