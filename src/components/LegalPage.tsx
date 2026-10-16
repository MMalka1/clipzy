import Link from "next/link";
import { PaperClip } from "@/components/Hand";
import LangSwitch from "@/components/LangSwitch";
import Logo from "@/components/Logo";
import SiteFooter from "@/components/SiteFooter";
import { ICON_Z } from "@/components/brand-paths";
import type { Locale } from "@/i18n/config";
import { getLocale } from "@/i18n/server";
import landing from "@/i18n/dict/landing";
import supportDict from "@/i18n/dict/support";
import type { LegalDoc } from "@/lib/legal";
import { LEGAL_DATE } from "@/lib/support";

/** Надписи «бумаги» — только декор (aria-hidden): шапка листа, номер страницы, кольцо печати */
const SHEET: Record<Locale, { copy: string; page: string; seal: string }> = {
  ru: { copy: "Экз. пользователя", page: "стр. 1", seal: "CLIPZY · ДОКУМЕНТЫ · 2026 · " },
  en: { copy: "User copy", page: "p. 1", seal: "CLIPZY · DOCUMENTS · 2026 · " },
};

// Печать: буквы по кругу — каждая своим <text> с поворотом (как штемпель в PostStamp: без textPath и id)
const C = 56;
const RING = 43.5;

function Seal({ ring }: { ring: string }) {
  const chars = [...ring];
  const step = 360 / chars.length;
  const k = 34 / ICON_Z.side;
  return (
    <svg viewBox="0 0 112 112" className="pg-seal bottom-10 right-10 hidden md:block" fill="none" stroke="currentColor" aria-hidden="true">
      <circle cx={C} cy={C} r={53.5} strokeWidth={2.4} />
      <circle cx={C} cy={C} r={34} strokeWidth={1.2} />
      <g fill="currentColor" stroke="none" className="font-mono" fontSize={8.4} fontWeight={700}>
        {chars.map((ch, i) => {
          const a = -90 + i * step;
          const r = (a * Math.PI) / 180;
          const x = (C + RING * Math.cos(r)).toFixed(2);
          const y = (C + RING * Math.sin(r)).toFixed(2);
          return (
            <text key={i} x={x} y={y} transform={`rotate(${(a + 90).toFixed(1)} ${x} ${y})`} textAnchor="middle" dominantBaseline="central">
              {ch}
            </text>
          );
        })}
      </g>
      {/* в центре — Z-«плей» из логотипа */}
      <path
        d={ICON_Z.d}
        fill="currentColor"
        stroke="none"
        fillRule="evenodd"
        transform={`translate(${(C - ICON_Z.cx * k).toFixed(2)} ${(C - ICON_Z.cy * k).toFixed(2)}) scale(${k.toFixed(4)})`}
      />
    </svg>
  );
}

/**
 * Страница документа: политика конфиденциальности или пользовательское соглашение.
 * Отпечатанный лист поверх стопки: шапка и номера разделов — как на машинке, текст — обычным шрифтом
 * (его читают целиком), скрепка держит стопку, внизу — номер страницы и печать.
 */
export default async function LegalPage({ doc, other }: { doc: LegalDoc; other: "privacy" | "terms" }) {
  const locale = await getLocale();
  const t = supportDict[locale].legal;
  const s = SHEET[locale];
  const logoLabel = landing[locale].logoHome;

  return (
    <div className="paper flex min-h-dvh flex-col">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between gap-4 px-5 py-5">
        <Logo label={logoLabel} />
        <LangSwitch />
      </header>
      <main className="flex-1 px-4 pb-24 pt-10 sm:px-5">
        <div className="pg-doc mx-auto max-w-3xl">
          <span className="pg-doc-under pg-doc-under-b" aria-hidden="true" />
          <span className="pg-doc-under pg-doc-under-a" aria-hidden="true" />
          <article className="pg-doc-sheet px-5 pb-10 pt-8 sm:px-12 sm:pt-9">
            <div className="pg-doc-head" aria-hidden="true">
              {/* слева место под скрепку */}
              <span className="pl-10 sm:pl-6">CLIPZY · {supportDict[locale].footer.docs}</span>
              <span className="hidden sm:inline">{s.copy}</span>
            </div>
            {/* «конфиденциальности» — длинное слово: на телефоне кегль идёт от ширины экрана, чтобы слово
                помещалось на листе целиком (break-word — только на случай совсем узкого экрана) */}
            <h1 className="text-[clamp(23px,7.4vw,30px)] font-extrabold leading-tight tracking-[-0.03em] [overflow-wrap:break-word] max-sm:text-balance sm:text-[38px]">
              {doc.title}
            </h1>
            <p className="mt-3 font-mono text-[12.5px] tracking-[0.02em] text-faint">
              {t.edition} {LEGAL_DATE}
            </p>
            {t.enNote && <p className="mt-4 rounded-sm border-l-2 border-line-strong bg-raised/60 px-3 py-2 text-sm text-dim">{t.enNote}</p>}
            {doc.intro && <p className="mt-6 text-[16px] leading-relaxed text-dim">{doc.intro}</p>}
            {doc.sections.map((sec) => {
              // «1. Общие положения»: номер — моноширинным, как отбит на машинке; сам текст заголовка не меняется
              const m = /^(\d+)\.\s+(.+)$/.exec(sec.title);
              return (
                <section key={sec.title} className="mt-9">
                  <h2 className="flex items-baseline text-[19px] font-semibold">
                    {m ? (
                      <>
                        <span className="pg-secno">{m[1]}.</span>
                        <span>{m[2]}</span>
                      </>
                    ) : (
                      sec.title
                    )}
                  </h2>
                  <div className={`mt-3 space-y-2.5 text-[15.5px] leading-relaxed ${m ? "sm:pl-[2.25rem]" : ""}`}>
                    {sec.items.map((item, i) =>
                      Array.isArray(item) ? (
                        <ul key={i} className="list-disc space-y-1.5 pl-6 marker:text-faint">
                          {item.map((li) => (
                            <li key={li}>{li}</li>
                          ))}
                        </ul>
                      ) : (
                        <p key={i}>{item}</p>
                      ),
                    )}
                  </div>
                </section>
              );
            })}
            {doc.outro && <p className="mt-9 border-t border-dashed border-line-strong pt-6 text-[15px] leading-relaxed text-dim">{doc.outro}</p>}
            <p className="mt-10 flex flex-wrap gap-x-6 gap-y-2 text-sm pointer-coarse:gap-y-0">
              <Link href="/" className="text-dim hover:text-fg pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
                ← {t.back}
              </Link>
              <Link
                href={`/${other}`}
                className="text-dim hover:text-fg pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center"
              >
                {supportDict[locale].footer[other]}
              </Link>
            </p>
            <p className="pg-doc-foot" aria-hidden="true">
              — {s.page} —
            </p>
            <Seal ring={s.seal} />
          </article>
          {/* скрепка держит всю стопку — одна на три листа */}
          <PaperClip className="pg-clip absolute -top-7 left-7 z-10 h-[76px] w-7 -rotate-[7deg]" />
        </div>
      </main>
      <SiteFooter logoLabel={logoLabel} />
    </div>
  );
}
