import Link from "next/link";
import type { Locale } from "@/i18n/config";
import type landing from "@/i18n/dict/landing";
import { cssVars } from "@/lib/cssVars";
import CtaIcon from "./CtaIcon";

type T = (typeof landing)["ru"]["final"];

// Вызывной лист под хлопушкой: пустые графы бланка заполнены на машинке, а время сбора поправлено красной ручкой —
// «завтра» зачёркнуто, рядом от руки «сейчас!». Строки — только для глаза (aria-hidden).
// Компонент получает лишь свой кусок словаря (на SEO-страницах — свой), поэтому язык бланка берём по тексту доски
const SHEET: Record<Locale, { rows: [string, string, string?][]; form: string; flag: string }> = {
  ru: {
    rows: [
      ["Сбор", "завтра", "сейчас!"],
      ["Площадка", "ваш браузер"],
      ["Монтаж", "Clipzy"],
      ["Грим и свет", "не нужны"],
    ],
    form: "Вызывной лист № 001 · смена 1 из 1",
    flag: "мотор!",
  },
  en: {
    rows: [
      ["Call time", "tomorrow", "now!"],
      ["Location", "your browser"],
      ["Editor", "Clipzy"],
      ["Hair & lights", "not needed"],
    ],
    form: "Call sheet No. 001 · day 1 of 1",
    flag: "action!",
  },
};

/**
 * Финальный призыв — кинохлопушка: при появлении палка захлопывается, карточка вздрагивает.
 * Навели на кнопку (или дошли Tab'ом) — палка приподнимается на шарнире, «на взводе»; нажали — хлопает.
 * Доска — грифельная, значения сцены и дубля написаны мелом; лежит на вызывном листе, из-под неё торчит
 * жёлтый флажок-закладка. Всё движение — CSS (paper-physics.css, paper-final.css), кнопка остаётся обычной ссылкой.
 */
export default function FinalClap({ t }: { t: T }) {
  const sheet = SHEET[/[а-яё]/i.test(t.cta) ? "ru" : "en"];
  return (
    <section id="start" className="px-5 pb-36 pt-6 md:pb-40 md:pt-10">
      {/* Стопка на столе: снизу лист, на нём флажок, сверху доска. Лист и флажок — соседи доски, а не дети:
          от удара вздрагивает только доска (.clap), бумага под ней лежит */}
      <div className="clap-desk relative isolate mx-auto max-w-2xl">
        <div className="callsheet" data-reveal="callsheet" aria-hidden="true">
          <div className="callsheet-form">
            <dl className="callsheet-rows">
              {sheet.rows.map(([k, v, fix]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>
                    {fix ? (
                      <>
                        <s className="callsheet-struck">{v}</s> <span className="callsheet-fix">{fix}</span>
                      </>
                    ) : (
                      v
                    )}
                  </dd>
                </div>
              ))}
            </dl>
            <p className="callsheet-foot">{sheet.form}</p>
          </div>
        </div>
        <span className="callsheet-flag" data-reveal="callsheet-flag" style={cssVars({ "--d": "950ms" })} aria-hidden="true">
          <span>{sheet.flag}</span>
        </span>

        <div data-reveal="up" className="clap relative mx-auto max-w-2xl -rotate-[1deg] [--cta-cut:var(--color-signal)]">
          {/* Шарнир — отдельная обёртка: у .clap-top transform занят захлопом при появлении, наведение поворачивает её */}
          <div className="clap-hinge" aria-hidden="true">
            <div className="clap-stick clap-top" />
          </div>
          <div className="clap-stick" aria-hidden="true" />
          <span className="clap-pin" aria-hidden="true" />
          <div className="clap-body clap-slate rounded-b-[16px] px-4 pb-8 pt-6 text-[#f3eee3] shadow-[0_28px_50px_-28px_rgba(40,25,5,.7)] min-[380px]:px-5 sm:px-12 sm:pb-10 sm:pt-7">
            {/* на узком телефоне графы уже — мел мельче, чтобы «последний» не вылезал из графы */}
            <dl className="grid grid-cols-3 border border-[#f3eee3]/25 font-mono text-[11px] uppercase tracking-wider">
              {t.slate.map(([k, v]) => (
                <div key={k} className="min-w-0 border-r border-[#f3eee3]/25 px-2 py-2 last:border-r-0 min-[380px]:px-3">
                  <dt className="truncate text-[#f3eee3]/60">{k}</dt>
                  <dd className="clap-chalk mt-1 font-hand text-[18px] normal-case leading-tight tracking-normal [overflow-wrap:anywhere] min-[380px]:text-[20px]">
                    {v}
                  </dd>
                </div>
              ))}
            </dl>
            <h2 className="mt-7 text-[30px] max-sm:text-balance font-extrabold leading-[1.05] tracking-[-0.03em] min-[380px]:text-[32px] sm:text-[44px]">{t.title}</h2>
            <p className="mt-3 max-w-md text-[17px] leading-relaxed text-[#cfc6b6] max-sm:text-pretty">{t.text}</p>
            <Link
              href="/app"
              className="cta relative mt-8 inline-flex h-13 items-center gap-2 whitespace-nowrap rounded-full bg-signal px-6 text-[16px] font-semibold text-[#17140f] transition-transform hover:-rotate-1 min-[380px]:px-7 min-[380px]:text-[17px]"
            >
              {t.cta}
              <CtaIcon />
            </Link>
            <p className="mt-4 text-sm text-[#cfc6b6]">{t.note}</p>
          </div>
        </div>
      </div>
    </section>
  );
}
