import { cssVars } from "@/lib/cssVars";

/**
 * Листы на столе монтажёра — чистая декорация (aria-hidden), смысла в них нет, только «руки» и фактура.
 *
 * ContactSheet — контактный лист под двумя рилсами первого экрана: три полоски плёнки по четыре кадра
 * из тех же съёмок. Жёлтым восковым карандашом обведены удачные кадры, красным крестом — брак:
 * так монтажёр отбирает дубли, прежде чем резать. Лист лежит под полароидами — читается фоном.
 * Только с планшета: на телефоне рилсам и так тесно, а картинки в display:none с loading="lazy" не грузятся.
 *
 * CuttingMat — разметка режущего коврика на графитовой полосе «Что умеет»: сетка 1 см / 5 см,
 * одна направляющая 45° и линейка с цифрами по верхнему краю (линейка — только на компьютере).
 */

type Frame = {
  src: string;
  /** какую часть кадра видно в окошке 3:2 — исходники вертикальные, лицо держим в кадре */
  pos: string;
  /** «наезд»: тот же исходник, но крупнее — как соседний дубль (в style — строкой: к числу React допишет «px») */
  zoom?: number;
  mark?: "pick" | "pick2" | "reject";
};

// Подкаст из демо: общий план, гостья, ведущая — как шла съёмка. Номера кадров идут подряд через все полоски
const STRIPS: Frame[][] = [
  [
    { src: "/demo/source.jpg", pos: "50% 45%" },
    { src: "/demo/source.jpg", pos: "22% 40%", zoom: 1.7, mark: "reject" },
    { src: "/demo/reel-1.jpg", pos: "50% 0%" },
    { src: "/demo/reel-1.jpg", pos: "56% 8%", zoom: 1.35, mark: "pick" },
  ],
  [
    { src: "/demo/source.jpg", pos: "76% 42%", zoom: 1.7 },
    { src: "/demo/reel-2.jpg", pos: "50% 36%" },
    { src: "/demo/reel-3.jpg", pos: "50% 37%" },
    { src: "/demo/reel-3.jpg", pos: "50% 36%", zoom: 1.4, mark: "pick2" },
  ],
  [
    { src: "/demo/source.jpg", pos: "50% 60%" },
    { src: "/demo/reel-2.jpg", pos: "48% 35%", zoom: 1.35 },
    { src: "/demo/reel-1.jpg", pos: "50% 14%" },
    { src: "/demo/source.jpg", pos: "36% 50%", zoom: 1.25 },
  ],
];
const FIRST = 12; // плёнку отсняли не с начала — номера как на середине ролика

// Обводка восковым карандашом: начинается сверху слева, обходит кадр и заходит на свой же хвост.
// Второй вариант — другой рукой: чуть шире, со сдвигом
const RING = {
  pick: "M24 9 C 44 1, 80 2, 93 17 C 103 30, 97 55, 72 64 C 48 72, 13 67, 6 47 C 1 31, 9 15, 31 8 C 42 5, 52 5, 61 7",
  pick2: "M70 6 C 90 9, 101 27, 95 47 C 89 63, 60 70, 34 66 C 12 62, 1 46, 5 30 C 9 14, 31 4, 55 5 C 66 6, 76 9, 83 13",
};

const pen = { fill: "none", strokeLinecap: "round", strokeLinejoin: "round", vectorEffect: "non-scaling-stroke" } as const;

function Mark({ kind }: { kind: NonNullable<Frame["mark"]> }) {
  if (kind === "reject") {
    // Крест жирным красным карандашом: два штриха, второй — чуть позже (см. paper-desk.css)
    return (
      <svg viewBox="0 0 100 70" preserveAspectRatio="none" className="csheet-x">
        <path d="M14 10 C 34 26, 58 44, 86 62" stroke="var(--color-rec)" strokeWidth={3.6} {...pen} />
        <path d="M84 8 C 64 24, 40 44, 15 61" stroke="var(--color-rec)" strokeWidth={3.6} {...pen} />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 100 70" preserveAspectRatio="none" className={`csheet-ring csheet-ring-${kind}`}>
      {/* тёмная кромка — чтобы жёлтый не терялся на молочной бумаге, сверху — восковой блеск штрихами */}
      <path d={RING[kind]} stroke="#b89a00" strokeOpacity={0.45} strokeWidth={5} {...pen} />
      <path d={RING[kind]} stroke="var(--color-signal)" strokeOpacity={0.9} strokeWidth={4} {...pen} />
      <path d={RING[kind]} stroke="#fff6b8" strokeOpacity={0.55} strokeWidth={1.2} strokeDasharray="7 4 2 5" {...pen} />
    </svg>
  );
}

export default function ContactSheet({ className = "" }: { className?: string }) {
  return (
    <div className={`csheet ${className}`} aria-hidden="true">
      {STRIPS.map((strip, s) => (
        <div key={s} className="csheet-strip">
          {strip.map((f, i) => {
            const n = FIRST + s * 4 + i;
            return (
              <div key={i} className="csheet-frame">
                <div className="csheet-pic">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={f.src}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    style={{ objectPosition: f.pos, scale: f.zoom ? String(f.zoom) : undefined, transformOrigin: f.pos }}
                  />
                </div>
                <div className="csheet-num">
                  <span>{n}</span>
                  <span>▸{n}A</span>
                </div>
                {f.mark && <Mark kind={f.mark} />}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

// Цифры линейки: по сантиметру; запас — на широкие мониторы (лишнее обрежет край полосы)
const CM = Array.from({ length: 64 }, (_, i) => i + 1);

export function CuttingMat() {
  return (
    <div className="cmat" aria-hidden="true">
      <i className="cmat-guide" />
      <div className="cmat-ruler">
        {CM.map((n) => (
          <span key={n} className={n % 5 === 0 ? "cmat-five" : undefined} style={cssVars({ "--n": n })}>
            {n}
          </span>
        ))}
      </div>
    </div>
  );
}
