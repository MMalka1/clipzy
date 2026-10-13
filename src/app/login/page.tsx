import type { Metadata } from "next";
import AuthForm from "@/components/AuthForm";
import LangSwitch from "@/components/LangSwitch";
import LegalLinks from "@/components/LegalLinks";
import Logo, { LogoIcon } from "@/components/Logo";
import { getProviders } from "@/lib/providers";
import type { Locale } from "@/i18n/config";
import { getLocale } from "@/i18n/server";
import auth from "@/i18n/dict/auth";
import { isLocalPath } from "@/lib/safe-path";

/** Надписи пропуска — только декор (aria-hidden) */
const PASS: Record<Locale, { title: string; stub: string; check: string }> = {
  ru: { title: "Пропуск · Clipzy", stub: "Вход в монтажную", check: "Контроль · 9:16" },
  en: { title: "Pass · Clipzy", stub: "Editing room access", check: "Checked · 9:16" },
};

// Шнурок: от кольца над щелью вправо по столу, вдоль карточки вниз и за край экрана
const STRAP = "M6 22 C 70 12, 150 8, 216 28 C 282 50, 270 160, 254 250 C 238 340, 252 432, 332 472 C 422 517, 560 500, 700 540 S 860 612, 990 604";
const STRAP_TEXT = Array(28).fill("CLIPZY · 9:16 · ").join("");

/**
 * Шнурок от пропуска — только на широком экране, рядом с карточкой хватает стола. Прозрачный хвостик с кнопкой
 * продет в щель, на кольце — жёлтая лента с надписью. Тени — сдвинутые копии формы, без filter
 */
function Lanyard() {
  return (
    <svg viewBox="-20 0 1010 640" className="pg-lanyard hidden lg:block" fill="none" aria-hidden="true">
      <path d={STRAP} stroke="rgba(60,40,10,0.16)" strokeWidth={17} strokeLinecap="round" transform="translate(2 4)" />
      <path id="pg-strap" d={STRAP} stroke="#d8bc06" strokeWidth={16} strokeLinecap="round" />
      <path d={STRAP} stroke="var(--color-signal, #f9dc0c)" strokeWidth={13} strokeLinecap="round" />
      <text className="font-mono" fontSize={7.5} fontWeight={700} letterSpacing={1.6} fill="#17140f" dominantBaseline="central">
        <textPath href="#pg-strap" startOffset={14}>
          {STRAP_TEXT}
        </textPath>
      </text>
      {/* прозрачный хвостик от щели до кольца, на нём — кнопка-заклёпка */}
      <rect x={-7} y={17} width={14} height={44} rx={4} fill="rgba(255,255,255,0.4)" stroke="rgba(80,80,90,0.45)" strokeWidth={1} />
      <circle cx={0} cy={38} r={3.4} fill="#c3c7cd" stroke="#7d8189" strokeWidth={0.8} />
      <circle cx={-0.8} cy={37.2} r={1} fill="#fff" opacity={0.8} />
      {/* разъёмное кольцо */}
      <circle cx={0} cy={22} r={6.5} stroke="rgba(60,40,10,0.2)" strokeWidth={2.4} transform="translate(1 2)" />
      <circle cx={0} cy={22} r={6.5} stroke="#9a9ea6" strokeWidth={2.4} />
      <circle cx={0} cy={22} r={6.5} stroke="#eef0f3" strokeWidth={0.8} strokeDasharray="10 31" transform="rotate(-120 0 22)" />
    </svg>
  );
}

export async function generateMetadata(): Promise<Metadata> {
  return { title: auth[await getLocale()].meta.loginTitle };
}

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const params = await searchParams;
  // Только свои пути: «//evil.com» тоже начинается с «/», но уводит на чужой сайт
  const next = typeof params.next === "string" && isLocalPath(params.next) ? params.next : "/app";
  const mode = params.mode === "signin" ? "signin" : "signup";
  const verified = params.verified === "1";
  const locale = await getLocale();
  const t = auth[locale].login;
  const p = PASS[locale];

  return (
    <main className="paper flex min-h-dvh flex-col">
      <header className="flex h-16 items-center justify-between px-5">
        <Logo />
        <LangSwitch />
      </header>
      <div className="flex flex-1 items-center justify-center px-5 py-12">
        <div className="w-full max-w-sm">
          <h1 className="text-center text-[28px] font-semibold tracking-[-0.03em]">
            {mode === "signin" ? t.welcomeBack : t.signupTitle}
          </h1>
          <p className="mt-2 text-center text-dim">{t.sub}</p>
          {verified && (
            <p className="mt-4 rounded-lg border border-signal/30 bg-signal/10 px-3 py-2 text-center text-sm">
              {t.verified}
            </p>
          )}
          {/* Форма входа — на пропуске: щель под шнурок, красная линия учётной карточки, корешок, пробитый
              компостером. Сама форма (AuthForm) не меняется — бумага только вокруг неё */}
          <div className="pg-pass mt-8 lg:mt-12">
            <span className="pg-pass-paper" aria-hidden="true" />
            <span className="pg-pass-slot" aria-hidden="true" />
            <Lanyard />
            <div className="pg-pass-head" aria-hidden="true">
              <span className="flex items-center gap-2.5">
                <LogoIcon className="h-6 w-6" />
                {p.title}
              </span>
              <span className="font-medium text-[#5c5549]">№ 9:16</span>
            </div>
            <div className="px-6 pb-7 pt-6">
              <AuthForm providers={getProviders()} initialMode={mode} callbackURL={next} />
            </div>
            <div className="pg-pass-stub" aria-hidden="true">
              {p.stub}
              <small>{p.check}</small>
              <svg viewBox="0 0 16 18" className="pg-pass-punch" fill="none">
                {/* у дырки есть глубина: тень от верхней кромки картона на столе под ней */}
                <path d="M2.2 1.6 L14.6 9 L2.2 16.4 Z" fill="rgba(60,40,10,0.16)" />
                <path d="M2.4 2.6 L13.4 9" stroke="rgba(60,40,10,0.35)" strokeWidth={1.2} strokeLinecap="round" />
              </svg>
            </div>
            {/* выбитый треугольник лежит на столе рядом */}
            <svg viewBox="0 0 16 18" className="pg-pass-chad" aria-hidden="true">
              <path d="M2.2 1.6 L14.6 9 L2.2 16.4 Z" fill="#f3eee1" stroke="#e2dacb" strokeWidth={0.6} strokeLinejoin="round" transform="rotate(28 8 9)" />
            </svg>
          </div>
        </div>
      </div>
      <LegalLinks className="px-5 pb-8" />
    </main>
  );
}
