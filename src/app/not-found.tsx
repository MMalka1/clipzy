import type { Metadata } from "next";
import Link from "next/link";
import CtaIcon from "@/components/CtaIcon";
import { HandArrow, Note } from "@/components/Hand";
import LangSwitch from "@/components/LangSwitch";
import Logo from "@/components/Logo";
import Marked from "@/components/Marked";
import SiteFooter from "@/components/SiteFooter";
import type { Dict } from "@/i18n/config";
import landing from "@/i18n/dict/landing";
import { getLocale } from "@/i18n/server";

// Тексты страницы — здесь, а не в общем словаре: их больше нигде нет
const COPY: Dict<{
  metaTitle: string;
  label: string;
  title: string;
  mark: string;
  lead: string;
  home: string;
  editor: string;
  note: [string, string];
}> = {
  ru: {
    metaTitle: "Кадр не найден — Clipzy",
    label: "Ошибка 404 · кадр не найден",
    title: "Этот кадр вырезан",
    mark: "вырезан",
    lead: "Такой страницы нет: её вырезали при монтаже или в ссылке опечатка. Остальной ролик на месте.",
    home: "На главную",
    editor: "В редактор",
    note: ["кадр 404 — не вошёл", "в финальный монтаж"],
  },
  en: {
    metaTitle: "Frame not found — Clipzy",
    label: "Error 404 · frame not found",
    title: "This frame was cut",
    mark: "cut",
    lead: "There's no such page: it was cut in the edit, or the link has a typo. The rest of the reel is still here.",
    home: "Back to home",
    editor: "Open the editor",
    note: ["frame 404 didn't make", "the final cut"],
  },
};

export async function generateMetadata(): Promise<Metadata> {
  return { title: COPY[await getLocale()].metaTitle };
}

// Кадры на плёнке — тот же подкаст, что в контактном листе на главной: общий план и наезды на гостью и ведущую.
// Одна картинка на все кадры — грузится один раз
const SHOTS = [
  { pos: "50% 45%" },
  { pos: "16% 46%", zoom: "210%" },
  { pos: "76% 40%", zoom: "200%" },
  { pos: "40% 55%", zoom: "140%" },
  { pos: "24% 44%", zoom: "260%" },
  { pos: "70% 46%", zoom: "150%" },
];
const PER_PIECE = 11; // с запасом на широкий монитор: обрывки уходят за края экрана (то же число — --per-piece в CSS)

/** Обрывок плёнки: кадры от места разреза наружу — слева 403, 402…, справа 405, 406… */
function Piece({ side }: { side: "a" | "b" }) {
  return (
    <div className={`nf-piece nf-piece--${side}`}>
      {Array.from({ length: PER_PIECE }, (_, i) => {
        const shot = SHOTS[(side === "a" ? i * 2 + 1 : i * 2) % SHOTS.length];
        return (
          <div
            key={i}
            className="nf-frame"
            data-n={side === "a" ? 403 - i : 405 + i}
            style={{ backgroundPosition: shot.pos, backgroundSize: shot.zoom ?? "cover" }}
          />
        );
      })}
    </div>
  );
}

/** Ножницы лежат на столе раскрытыми — ими только что вырезали кадр */
function Scissors() {
  return (
    <svg viewBox="0 0 220 110" className="nf-scissors">
      <defs>
        <linearGradient id="nf-steel" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f4f4f2" />
          <stop offset="0.45" stopColor="#c9cbcd" />
          <stop offset="1" stopColor="#8d9196" />
        </linearGradient>
        <linearGradient id="nf-grip" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#4a4d54" />
          <stop offset="1" stopColor="#1f2024" />
        </linearGradient>
      </defs>
      {/* нижнее лезвие идёт от верхней ручки — половинки перекрещиваются на винте */}
      <path d="M112 50 L214 79 L207 81.5 L113 62 Z" fill="url(#nf-steel)" stroke="#6f7378" strokeWidth="0.8" />
      <path d="M70 34 L120 50 L116 61 L66 44 Z" fill="url(#nf-grip)" />
      <path
        fillRule="evenodd"
        fill="url(#nf-grip)"
        d="M48 9 C 66 9, 78 19, 78 31 C 78 43, 66 52, 48 52 C 30 52, 18 43, 18 31 C 18 19, 30 9, 48 9 Z M48 18 C 36 18, 28 24, 28 31 C 28 38, 36 43, 48 43 C 60 43, 68 38, 68 31 C 68 24, 60 18, 48 18 Z"
      />
      <path d="M112 60 L214 33 L208 30 L113 48 Z" fill="url(#nf-steel)" stroke="#6f7378" strokeWidth="0.8" />
      <path d="M76 78 L120 58 L116 48 L70 68 Z" fill="url(#nf-grip)" />
      <path
        fillRule="evenodd"
        fill="url(#nf-grip)"
        d="M46 56 C 68 56, 84 67, 84 81 C 84 95, 68 105, 46 105 C 24 105, 10 95, 10 81 C 10 67, 24 56, 46 56 Z M46 66 C 32 66, 21 72, 21 81 C 21 90, 32 95, 46 95 C 60 95, 73 90, 73 81 C 73 72, 60 66, 46 66 Z"
      />
      {/* блик по краю лезвий и винт */}
      <path d="M118 52.5 L208 31.5" stroke="#fff" strokeOpacity="0.7" strokeWidth="1" strokeLinecap="round" />
      <path d="M118 57.5 L206 79" stroke="#fff" strokeOpacity="0.45" strokeWidth="1" strokeLinecap="round" />
      <circle cx="116" cy="55" r="5.5" fill="#b9bcc0" stroke="#5d6166" strokeWidth="1" />
      <path d="M113 57 L119 53" stroke="#5d6166" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  );
}

/**
 * 404: «Этот кадр вырезан». На столе — плёнка, из которой ножницами вырезали кадр: обрывки лежат как лежали,
 * пустой кадр 404 выпал из прорехи и перечёркнут красным восковым карандашом. Рядом — ножницы и пометка ручкой.
 * Сцена — декорация (aria-hidden); смысл — в заголовке, тексте и двух ссылках. Движение — paper-brand.css.
 */
export default async function NotFound() {
  const locale = await getLocale();
  const t = COPY[locale];
  const logoLabel = landing[locale].logoHome;

  return (
    <div className="paper flex min-h-dvh flex-col">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between gap-4 px-5 py-5">
        <Logo label={logoLabel} />
        <LangSwitch />
      </header>
      <main className="nf flex-1 px-5 pb-20">
        <div className="nf-scene -mx-5" aria-hidden="true">
          <div className="nf-strip">
            <div className="nf-shade nf-shade--a" />
            <div className="nf-shade nf-shade--b" />
            <Piece side="a" />
            <Piece side="b" />
          </div>
          <div className="nf-cut">
            <div className="nf-piece nf-piece--one">
              <div className="nf-frame nf-frame--empty" data-n={404} />
            </div>
            {/* Крест восковым карандашом: два штриха, второй — чуть позже. Края рвёт шум (фильтр на маленькой
                статичной картинке — дёшево), сверху — светлая полоса воска */}
            <svg viewBox="0 0 100 70" preserveAspectRatio="none" className="nf-x">
              <filter id="nf-wax" x="-10%" y="-10%" width="120%" height="120%">
                <feTurbulence type="fractalNoise" baseFrequency="0.7" numOctaves="2" seed="3" />
                <feDisplacementMap in="SourceGraphic" scale="2.4" xChannelSelector="R" yChannelSelector="G" />
              </filter>
              <g filter="url(#nf-wax)">
                <path d="M10 8 C 32 24, 60 46, 92 64" />
                <path d="M90 6 C 66 22, 40 44, 9 63" />
                <path className="nf-x-wax" d="M10 8 C 32 24, 60 46, 92 64" />
                <path className="nf-x-wax" d="M90 6 C 66 22, 40 44, 9 63" />
              </g>
            </svg>
          </div>
          <Scissors />
          <div className="nf-note">
            <Note write className="block text-right text-[20px] lg:text-[23px]">
              {t.note[0]}
              <br />
              {t.note[1]}
            </Note>
            <HandArrow kind="curve" draw className="nf-arrow" />
          </div>
        </div>

        <div className="mx-auto max-w-2xl text-center">
          <span className="dymo nf-label -rotate-1">{t.label}</span>
          <h1 className="mt-5 text-[40px] font-extrabold leading-[1.02] tracking-[-0.035em] sm:text-[60px]">
            <Marked text={t.title} mark={t.mark} />
          </h1>
          <p className="mx-auto mt-5 max-w-lg text-[16px] leading-relaxed text-dim sm:text-[18px]">{t.lead}</p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-x-4 gap-y-5">
            <Link
              href="/"
              className="cta relative inline-flex h-12 items-center gap-2 rounded-full bg-signal px-6 font-semibold text-[#17140f] shadow-[0_14px_24px_-16px_rgba(110,80,0,.7)] transition-transform hover:-rotate-1"
            >
              {t.home}
              <CtaIcon />
            </Link>
            <Link
              href="/app"
              className="cta relative inline-flex h-12 items-center gap-2 rounded-full bg-fg px-6 font-semibold text-ink transition-transform hover:rotate-1"
            >
              {t.editor}
              <CtaIcon />
            </Link>
          </div>
        </div>
      </main>
      <SiteFooter logoLabel={logoLabel} />
    </div>
  );
}
