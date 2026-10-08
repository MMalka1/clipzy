import type { Locale } from "@/i18n/config";
import type growth from "@/i18n/dict/growth";
import type { DayMoney } from "@/lib/revenue";
import { mskNoon, plainRub, rub } from "./format";

type T = (typeof growth)["ru"]["admin"]["money"]["chart"];

/*
 * Выручка по дням за 30 дней: столбики без библиотеки и без JS на клиенте. Подсказка — на :hover (мышь) и :focus:
 * столбец можно выбрать Tab-ом или тапнуть на телефоне, где :hover нет.
 * Цвет — тёмная ступень фирменного жёлтого (#9c7a00): на панели #fbf8f1 контраст выше 3:1 (проверено валидатором палитры).
 * Ряд один, поэтому без легенды; подписан только самый большой день, остальное — в подсказке и в таблице под графиком.
 */
const BAR = "bg-[#9c7a00] group-hover:bg-[#b8920a] group-focus:bg-[#b8920a]";

/** Круглая верхняя граница шкалы: 1, 2, 2,5 или 5 × 10ⁿ. */
function niceTop(max: number) {
  if (max <= 0) return 1000;
  const step = 10 ** Math.floor(Math.log10(max));
  return [1, 2, 2.5, 5, 10].map((m) => m * step).find((v) => v >= max) ?? 10 * step;
}

export default function RevenueChart({ days, t, locale }: { days: DayMoney[]; t: T; locale: Locale }) {
  const lang = locale === "ru" ? "ru-RU" : "en-US";
  const short = new Intl.DateTimeFormat(lang, { day: "numeric", month: "short", timeZone: "Europe/Moscow" });
  const long = new Intl.DateTimeFormat(lang, { weekday: "short", day: "numeric", month: "long", timeZone: "Europe/Moscow" });
  const max = Math.max(0, ...days.map((d) => d.revenue));
  const top = niceTop(max);
  const ticks = [0, top / 2, top];
  const peak = max > 0 ? days.findIndex((d) => d.revenue === max) : -1;
  const total = days.reduce((sum, d) => sum + d.revenue, 0);
  const last = days.length - 1;
  // Подписи под каждым седьмым днём от сегодня; на телефоне — под каждым четырнадцатым, иначе налезают друг на друга
  const labeled = (i: number) => (last - i) % 7 === 0;
  const phoneHidden = (i: number) => ((last - i) % 14 === 7 ? "hidden sm:block" : "");
  // У краёв подсказка и подпись прижимаются внутрь, чтобы не вылезти за карточку
  const align = (i: number) => (i < 6 ? "left-0" : i > last - 6 ? "right-0" : "left-1/2 -translate-x-1/2");

  return (
    <figure className="rounded-xl border border-line bg-panel p-4 sm:p-5">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span className="font-semibold">{t.title}</span>
        <span className="text-sm font-semibold">{t.total(rub(total))}</span>
        <span className="w-full text-xs text-faint">{t.note}</span>
      </figcaption>

      <div className="mt-8 flex h-44">
        {/* Шкала: 0, середина, верх */}
        <div aria-hidden="true" className="relative w-12 shrink-0 sm:w-14">
          {ticks.map((v) => (
            <span
              key={v}
              className="absolute right-2 translate-y-1/2 font-mono text-[11px] tabular-nums leading-none text-faint"
              style={{ bottom: `${(v / top) * 100}%` }}
            >
              {plainRub(v)}
            </span>
          ))}
        </div>
        <div className="relative min-w-0 flex-1">
          {ticks.map((v) => (
            <div
              key={v}
              aria-hidden="true"
              className={`absolute inset-x-0 border-t ${v === 0 ? "border-line-strong" : "border-line"}`}
              style={{ bottom: `${(v / top) * 100}%` }}
            />
          ))}
          {max === 0 && <p className="absolute inset-0 grid place-items-center text-sm text-faint">{t.empty}</p>}
          <ol className="absolute inset-0 flex items-end gap-[2px]">
            {days.map((d, i) => {
              const date = i === last ? `${t.today}, ${long.format(mskNoon(d.day))}` : long.format(mskNoon(d.day));
              return (
                // Столбец целиком — цель для мыши, пальца и Tab: попадать по тонкому столбику не нужно
                <li key={d.day} tabIndex={0} className="group relative flex h-full min-w-0 flex-1 items-end justify-center">
                  <span className="sr-only">{`${date}: ${rub(d.revenue)}, ${t.payments(d.payments)}`}</span>
                  <span
                    aria-hidden="true"
                    className={`relative block w-full max-w-6 rounded-t-[4px] transition-colors ${BAR}`}
                    style={{ height: `${(d.revenue / top) * 100}%` }}
                  >
                    {i === peak && (
                      <span
                        className={`absolute bottom-full mb-1 whitespace-nowrap text-[11px] font-semibold leading-none group-hover:invisible group-focus:invisible ${align(i)}`}
                      >
                        {rub(d.revenue)}
                      </span>
                    )}
                    <span
                      className={`pointer-events-none absolute bottom-full z-10 mb-2 hidden whitespace-nowrap rounded-md bg-fg px-2.5 py-1.5 text-left text-xs leading-snug text-ink shadow-lg group-hover:block group-focus:block ${align(i)}`}
                    >
                      <span className="block text-sm font-semibold">{rub(d.revenue)}</span>
                      <span className="block opacity-75">
                        {date} · {t.payments(d.payments)}
                      </span>
                    </span>
                  </span>
                </li>
              );
            })}
          </ol>
        </div>
      </div>

      {/* Даты под столбиками */}
      <div aria-hidden="true" className="relative ml-12 h-6 sm:ml-14">
        {days.map((d, i) =>
          labeled(i) ? (
            <span
              key={d.day}
              className={`absolute top-1.5 whitespace-nowrap font-mono text-[11px] leading-none text-faint ${i === last ? "right-0" : "-translate-x-1/2"} ${phoneHidden(i)}`}
              style={i === last ? undefined : { left: `${((i + 0.5) / days.length) * 100}%` }}
            >
              {i === last ? t.today : short.format(mskNoon(d.day))}
            </span>
          ) : null,
        )}
      </div>

      {/* Те же числа таблицей — без наведения и для скринридера */}
      <details className="mt-3">
        <summary className="cursor-pointer text-sm text-dim hover:text-fg">{t.table}</summary>
        <div className="mt-2 overflow-x-auto rounded-lg border border-line">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-faint">
                <th scope="col" className="px-3 py-2 font-medium">
                  {t.cols.day}
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  {t.cols.revenue}
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  {t.cols.payments}
                </th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {[...days].reverse().map((d) => (
                <tr key={d.day} className={`border-b border-line last:border-0 ${d.revenue ? "" : "text-faint"}`}>
                  <th scope="row" className="whitespace-nowrap px-3 py-1.5 text-left font-normal">
                    {long.format(mskNoon(d.day))}
                  </th>
                  <td className="whitespace-nowrap px-3 py-1.5 text-right">{rub(d.revenue)}</td>
                  <td className="px-3 py-1.5 text-right">{d.payments}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
