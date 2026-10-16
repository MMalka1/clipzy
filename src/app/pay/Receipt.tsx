import type { ReactNode } from "react";
import { HandArrow, Note } from "@/components/Hand";
import { WORDMARK, WORDMARK_CLIP, WORDMARK_ZY } from "@/components/brand-paths";
import type { Locale } from "@/i18n/config";
import { cssVars } from "@/lib/cssVars";

/** Отметка на чеке: штамп банка — или пустая рамка под него, пока банк не ответил */
export type ReceiptMark = "paid" | "failed" | "refunded" | "waiting";

/** Надписи чека — только декор (aria-hidden): шапка кассы, штампы, подвал */
const TEXT: Record<Locale, { kind: string; payment: string; tz: string; foot: string; marks: Record<ReceiptMark, string> }> = {
  ru: {
    kind: "Оплата тарифа · СБП",
    payment: "Платёж",
    tz: "МСК",
    foot: "Clipzy · 9:16",
    marks: { paid: "Оплачено", failed: "Не прошло", refunded: "Возврат", waiting: "Ждём банк" },
  },
  en: {
    kind: "Plan payment · SBP",
    payment: "Payment",
    tz: "MSK",
    foot: "Clipzy · 9:16",
    marks: { paid: "Paid", failed: "Declined", refunded: "Refunded", waiting: "Waiting for bank" },
  },
};

/** Пометки ручкой на чеке — тоже декор. NB — неразрывный пробел: на телефоне строка ломается после
 *  восклицания, а не посреди вопроса */
const NB = String.fromCharCode(160);
const NOTES: Record<Locale, { paid: string; failed: string }> = {
  ru: { paid: "приятного монтажа!", failed: `бывает! ещё${NB}разок?` },
  en: { paid: "happy editing!", failed: `happens! one${NB}more${NB}try?` },
};

/**
 * Пометка синей ручкой рядом со штампом и стрелка вниз — к первой кнопке (в редактор / попробовать ещё раз).
 * Пишется после удара штампа.
 */
export function PenNote({ locale, kind }: { locale: Locale; kind: "paid" | "failed" }) {
  return (
    <span className="flex max-w-[10.5rem] flex-col items-start sm:max-w-[13rem]" aria-hidden="true">
      <Note write style={cssVars({ "--write-delay": "1.45s" })} className="-rotate-3 text-[21px] leading-[1.05] min-[380px]:text-[23px] sm:text-[25px]">
        {NOTES[locale][kind]}
      </Note>
      <HandArrow kind="down" draw style={cssVars({ "--draw-delay": "2.1s" })} className="ml-5 mt-1 h-9 w-5 rotate-[12deg]" />
    </span>
  );
}

/** Когда «отпечатан» чек — время открытия страницы, по Москве, как и сроки тарифов */
function printedAt(locale: Locale) {
  const now = new Date();
  const tag = locale === "ru" ? "ru-RU" : "en-US";
  const zone = { timeZone: "Europe/Moscow" } as const;
  return {
    date: new Intl.DateTimeFormat(tag, { ...zone, day: "2-digit", month: "2-digit", year: "numeric" }).format(now),
    time: new Intl.DateTimeFormat(tag, { ...zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now),
  };
}

/** Логотип, отпечатанный термопринтером: одной чёрной краской, без жёлтого */
function PrintedWordmark() {
  return (
    <svg viewBox={`${WORDMARK.x} ${WORDMARK.y} ${WORDMARK.w} ${WORDMARK.h}`} className="mx-auto h-7 w-auto opacity-90">
      <path d={WORDMARK_CLIP} fill="#17140f" fillRule="evenodd" />
      <path d={WORDMARK_ZY} fill="#17140f" fillRule="evenodd" />
    </svg>
  );
}

/**
 * Чек оплаты на столе: отпечатанная шапка (касса, дата, номер платежа), заголовок и текст страницы — обычным
 * шрифтом, ниже — место под штамп банка и пометку ручкой, кнопки, штрихкод. Тексты и ссылки приходят со страницы,
 * чек добавляет только бумагу. Штамп падает, когда чек допечатался (--stamp-d); если оплату подтвердили
 * во время ожидания (router.refresh), он появится и прихлопнется прямо на глазах.
 */
export default function Receipt({
  locale,
  title,
  text,
  mark,
  code,
  note,
  after,
  children,
}: {
  locale: Locale;
  title: string;
  text: string;
  mark?: ReceiptMark;
  code?: string;
  note?: ReactNode;
  after?: ReactNode;
  children: ReactNode;
}) {
  const t = TEXT[locale];
  const { date, time } = printedAt(locale);
  return (
    <div className="pg-receipt mx-auto w-full max-w-[460px]" style={cssVars({ "--stamp-d": "0.95s" })}>
      <div className="pg-receipt-head" aria-hidden="true">
        <PrintedWordmark />
        <p className="mt-2.5">{t.kind}</p>
        <p className="flex justify-between gap-4">
          <span>{date}</span>
          <span>
            {time} {t.tz}
          </span>
        </p>
        {code && (
          <p className="flex justify-between gap-4">
            <span>{t.payment}</span>
            <span>№ {code}</span>
          </p>
        )}
      </div>
      <div className="pg-rule" aria-hidden="true" />
      <h1 className="text-[26px] font-extrabold leading-tight tracking-[-0.03em] sm:text-[30px]">{title}</h1>
      <p className="mt-3 text-[16.5px] leading-relaxed text-dim">{text}</p>
      {after}
      {mark && (
        <div className="pg-stampzone">
          {note}
          {mark === "waiting" ? (
            <span className="pg-stampslot" aria-hidden="true">
              {t.marks.waiting}
              <span className="pg-dots">
                <i />
                <i />
                <i />
              </span>
            </span>
          ) : (
            <span className={`pg-stamp ${mark === "paid" ? "pg-stamp-paid" : "pg-stamp-fail"}`} aria-hidden="true">
              <b>{t.marks[mark]}</b>
              <small>
                {date} · Clipzy
              </small>
            </span>
          )}
        </div>
      )}
      <div className={`flex flex-wrap gap-3 ${mark ? "mt-4" : "mt-8"}`}>{children}</div>
      <div className="pg-receipt-foot" aria-hidden="true">
        <div className="barcode" />
        {t.foot}
      </div>
    </div>
  );
}
