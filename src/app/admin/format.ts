import type { Locale } from "@/i18n/config";

/*
 * Числа для /admin. Деньги — всегда по-русски, «12 340 ₽»: разряды и знак рубля через неразрывный пробел,
 * чтобы сумма не разрывалась переносом. Минус — настоящий «−», а не дефис.
 */
const groups = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 });

export const plainRub = (n: number) => {
  const r = Math.round(n);
  return `${r < 0 ? "−" : ""}${groups.format(Math.abs(r)).replace(/\s/g, " ")}`;
};

export const rub = (n: number) => `${plainRub(n)} ₽`;

/** Доля: «4,2 %» / «4.2%». Делить не на что — «—». */
export function percent(part: number, whole: number, locale: Locale) {
  if (!whole) return "—";
  return new Intl.NumberFormat(locale === "ru" ? "ru-RU" : "en-US", { style: "percent", maximumFractionDigits: 1 }).format(part / whole);
}

/** Процент из настроек: 3,5 → «3,5 %». */
export const pctValue = (n: number, locale: Locale) =>
  new Intl.NumberFormat(locale === "ru" ? "ru-RU" : "en-US", { maximumFractionDigits: 2 }).format(n) + (locale === "ru" ? " %" : "%");

/** Дата «2026-10-07» (день по Москве) → момент в середине этого дня: форматируем с timeZone Europe/Moscow. */
export const mskNoon = (day: string) => new Date(`${day}T12:00:00+03:00`);
