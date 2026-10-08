import type { ReactNode } from "react";
import type { Locale } from "@/i18n/config";
import type growth from "@/i18n/dict/growth";
import { type Costs, type Profit, type RevenueStats, COST_LIMITS, PERIODS, profits } from "@/lib/revenue";
import { pctValue, percent, rub } from "./format";
import RevenueChart from "./RevenueChart";

type T = (typeof growth)["ru"]["admin"]["money"];

const sum = (x: Record<string, number>) => Object.values(x).reduce((a, b) => a + b, 0);

/**
 * Деньги на /admin: плитки с главным (выручка, прибыль, платящие, MRR, конверсия), выручка по периодам,
 * график за 30 дней, разбивка по тарифам и прибыль с формой расходов.
 */
export default function Revenue({
  stats,
  costs,
  t,
  locale,
  saveCostsAction,
  notice,
}: {
  stats: RevenueStats;
  costs: Costs;
  t: T;
  locale: Locale;
  saveCostsAction: (formData: FormData) => Promise<void>;
  /** saved — сохранили; fee / tax / fixed — ошибка в этом поле. */
  notice?: string;
}) {
  const lang = locale === "ru" ? "ru-RU" : "en-US";
  const month = new Intl.DateTimeFormat(lang, { month: "long", timeZone: "Europe/Moscow" }).format(stats.now);
  const asOf = new Intl.DateTimeFormat(lang, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Moscow",
  }).format(stats.now);
  const p = profits(stats, costs);
  const { paid, trial, lifetime } = stats.subscribers;
  const plans = (x: Record<string, number>) => t.byPlans(x.pro ?? 0, x.studio ?? 0);
  // notice приходит из адреса — берём только свои ключи (иначе ?costs=constructor достал бы метод объекта)
  const error = notice && Object.hasOwn(t.costs.errors, notice) ? t.costs.errors[notice] : undefined;
  const field = "h-10 w-full rounded-lg border border-line-strong bg-ink px-3 text-[15px] tabular-nums outline-none focus:border-dim";
  const planTitle = (plan: string) => plan[0].toUpperCase() + plan.slice(1);
  const planTotal = stats.byPlan.reduce((a, x) => ({ month: a.month + x.month, d30: a.d30 + x.d30, all: a.all + x.all }), {
    month: 0,
    d30: 0,
    all: 0,
  });

  return (
    <section id="money" aria-labelledby="money-title" className="mt-8 scroll-mt-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="money-title" className="text-xl font-bold">
          {t.title}
        </h2>
        <p className="font-mono text-[11px] uppercase tracking-wider text-faint">{t.asOf(asOf)}</p>
      </div>
      <p className="mt-1 max-w-2xl text-sm text-dim">{t.note}</p>

      {/* Главное — плитками */}
      <dl className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Tile className="col-span-2 lg:col-span-1" label={t.kpi.revenue(month)} value={rub(stats.periods.month.revenue)}>
          {t.payments(stats.periods.month.payments)}
        </Tile>
        <Tile label={t.kpi.profit(month)} value={rub(p.month.profit)} negative={p.month.profit < 0}>
          {costs.saved ? (
            t.kpi.profitNote
          ) : (
            <a href="#costs" className="font-medium text-fg underline decoration-signal decoration-2 underline-offset-2">
              {t.costs.fill}
            </a>
          )}
        </Tile>
        <Tile label={t.kpi.payers} value={String(sum(paid))}>
          {plans(paid)}
          {sum(trial) > 0 && <span className="block">{t.trialToo(sum(trial))}</span>}
        </Tile>
        <Tile label={t.kpi.mrr} value={rub(stats.mrr)}>
          {t.kpi.mrrNote}
        </Tile>
        <Tile label={t.kpi.conversion} value={percent(stats.users.paying, stats.users.registered, locale)}>
          {t.kpi.conversionNote(stats.users.paying, stats.users.registered)}
        </Tile>
      </dl>

      {/* Выручка по периодам */}
      <div className="mt-3 overflow-hidden rounded-xl border border-line">
        <dl className="grid grid-cols-2 gap-px bg-line sm:grid-cols-5">
          {PERIODS.map((k) => {
            const x = stats.periods[k];
            return (
              <div key={k} className={`bg-panel px-4 py-3 ${k === "all" ? "col-span-2 sm:col-span-1" : ""}`}>
                <dt className="text-xs text-dim">{t.periods[k]}</dt>
                <dd className="mt-1 text-lg font-semibold">{rub(x.revenue)}</dd>
                <dd className="text-xs text-faint">
                  {t.payments(x.payments)}
                  {x.chargebacks > 0 && <span className="block text-rec">{t.refunds(x.chargebacks, rub(x.chargebackSum))}</span>}
                </dd>
              </div>
            );
          })}
        </dl>
      </div>

      <div className="mt-3">
        <RevenueChart days={stats.daily} t={t.chart} locale={locale} />
      </div>

      <div className="mt-3 grid gap-3 lg:grid-cols-2">
        {/* По тарифам */}
        <div className="rounded-xl border border-line bg-panel p-4 sm:p-5">
          <h3 className="font-semibold">{t.byPlan.title}</h3>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs text-faint">
                  <th scope="col" className="py-2 pr-3 font-medium">
                    {t.byPlan.cols.plan}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    {t.byPlan.cols.month}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    {t.byPlan.cols.d30}
                  </th>
                  <th scope="col" className="py-2 pl-3 text-right font-medium">
                    {t.byPlan.cols.all}
                  </th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {stats.byPlan.map((x) => (
                  <tr key={x.plan} className="border-b border-line last:border-0">
                    <th scope="row" className="py-2 pr-3 text-left font-normal">
                      <span className="font-medium">{planTitle(x.plan)}</span>
                      <span className="block whitespace-nowrap text-xs text-faint">{t.payments(x.payments)}</span>
                    </th>
                    <td className="whitespace-nowrap px-3 py-2 text-right">{rub(x.month)}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right">{rub(x.d30)}</td>
                    <td className="whitespace-nowrap py-2 pl-3 text-right">{rub(x.all)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="tabular-nums">
                <tr className="border-t border-line-strong font-semibold">
                  <th scope="row" className="py-2 pr-3 text-left">
                    {t.byPlan.total}
                  </th>
                  <td className="whitespace-nowrap px-3 py-2 text-right">{rub(planTotal.month)}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right">{rub(planTotal.d30)}</td>
                  <td className="whitespace-nowrap py-2 pl-3 text-right">{rub(planTotal.all)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

        {/* Платежи и клиенты */}
        <div className="rounded-xl border border-line bg-panel p-4 sm:p-5">
          <h3 className="font-semibold">{t.details.title}</h3>
          <dl className="mt-2 divide-y divide-line text-sm">
            <Line label={t.details.payments30} value={String(stats.periods.d30.payments)}>
              {t.details.firstRepeat(stats.firstTime.d30, stats.repeat.d30)}
            </Line>
            <Line label={t.details.payers30} value={String(stats.payers.d30)}>
              {t.details.payersAll(stats.payers.all)}
            </Line>
            <Line label={t.details.arppu} value={stats.arppu.d30 === null ? "—" : rub(stats.arppu.d30)}>
              {t.details.arppuNote(stats.arppu.all === null ? "—" : rub(stats.arppu.all))}
            </Line>
            <Line label={t.details.refunds30} value={String(stats.periods.d30.chargebacks)}>
              {t.details.refundsNote(rub(stats.periods.d30.chargebackSum), stats.periods.all.chargebacks, rub(stats.periods.all.chargebackSum))}
            </Line>
            <Line label={t.details.checkout} value={percent(stats.checkout.paid, stats.checkout.created, locale)}>
              {t.details.checkoutNote(stats.checkout.paid, stats.checkout.created)}
            </Line>
            <Line label={t.details.registered} value={String(stats.users.registered)}>
              {t.details.registeredNote(stats.users.d30)}
            </Line>
            <Line label={t.details.trial} value={String(sum(trial))}>
              {plans(trial)}
            </Line>
            <Line label={t.details.lifetime} value={String(sum(lifetime))}>
              {plans(lifetime)}; {t.details.lifetimeNote}
            </Line>
            {stats.creatorTests.payments > 0 && (
              <Line label={t.details.creatorTests} value={String(stats.creatorTests.payments)}>
                {t.details.creatorTestsNote(rub(stats.creatorTests.sum))}
              </Line>
            )}
          </dl>
        </div>
      </div>

      {/* Прибыль и расходы */}
      <div id="costs" className="mt-3 scroll-mt-6 rounded-xl border border-line bg-panel p-4 sm:p-5">
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
          <div className="min-w-0">
            <h3 className="font-semibold">{t.profit.title}</h3>
            {!costs.saved && (
              <p className="mt-2 inline-block rounded-md bg-signal px-2 py-1 text-sm font-medium text-on-signal">{t.costs.fill}</p>
            )}
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-line text-xs text-faint">
                    <td />
                    <th scope="col" className="px-3 py-2 text-right font-medium">
                      {t.profit.month}
                      <span className="block font-normal">{t.profit.monthDays(p.month.days, p.month.monthDays)}</span>
                    </th>
                    <th scope="col" className="py-2 pl-3 text-right align-top font-medium">
                      {t.profit.d30}
                    </th>
                  </tr>
                </thead>
                <tbody className="tabular-nums">
                  <ProfitRow label={t.profit.revenue} month={p.month} d30={p.d30} pick={(x) => x.revenue} />
                  <ProfitRow label={t.profit.fee(pctValue(costs.feePct, locale))} month={p.month} d30={p.d30} pick={(x) => x.fee} expense />
                  <ProfitRow label={t.profit.tax(pctValue(costs.taxPct, locale))} month={p.month} d30={p.d30} pick={(x) => x.tax} expense />
                  <ProfitRow label={t.profit.fixed} month={p.month} d30={p.d30} pick={(x) => x.fixed} expense />
                </tbody>
                <tfoot className="tabular-nums">
                  <ProfitRow label={t.profit.profit} month={p.month} d30={p.d30} pick={(x) => x.profit} total />
                </tfoot>
              </table>
            </div>
            <p className="mt-3 max-w-xl text-xs leading-relaxed text-faint">{t.profit.formula}</p>
          </div>

          {/* key: после сохранения форма собирается заново с новыми значениями */}
          <form key={`${costs.feePct}:${costs.taxPct}:${costs.fixedMonthly}`} action={saveCostsAction} className="min-w-0">
            <h3 className="font-semibold">{t.costs.title}</h3>
            <div className="mt-3 grid gap-4 sm:grid-cols-3 lg:grid-cols-1">
              <label className="block text-sm">
                <span className="text-dim">{t.costs.fee}</span>
                <input
                  name="fee"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  max={COST_LIMITS.pct}
                  step={0.01}
                  defaultValue={costs.feePct}
                  aria-invalid={notice === "fee" || undefined}
                  className={`${field} mt-1`}
                />
                <span className="mt-1 block text-xs text-faint">{t.costs.feeHint}</span>
              </label>
              <label className="block text-sm">
                <span className="text-dim">{t.costs.tax}</span>
                <input
                  name="tax"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  max={COST_LIMITS.pct}
                  step={0.01}
                  defaultValue={costs.taxPct}
                  aria-invalid={notice === "tax" || undefined}
                  className={`${field} mt-1`}
                />
                <span className="mt-1 block text-xs text-faint">{t.costs.taxHint}</span>
              </label>
              <label className="block text-sm">
                <span className="text-dim">{t.costs.fixed}</span>
                <input
                  name="fixed"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={COST_LIMITS.fixed}
                  step={1}
                  defaultValue={costs.fixedMonthly}
                  aria-invalid={notice === "fixed" || undefined}
                  className={`${field} mt-1`}
                />
                <span className="mt-1 block text-xs text-faint">{t.costs.fixedHint}</span>
              </label>
            </div>
            <div className="mt-5 flex flex-wrap items-center gap-4">
              <button className="h-10 cursor-pointer rounded-full bg-fg px-5 text-sm font-semibold text-ink transition-transform hover:-rotate-1 motion-reduce:transition-none motion-reduce:hover:rotate-0">
                {t.costs.save}
              </button>
              <p role="status" className="text-sm">
                {error && <span className="text-rec">{error}</span>}
                {notice === "saved" && <span className="text-dim">{t.costs.saved}</span>}
              </p>
            </div>
          </form>
        </div>
      </div>
    </section>
  );
}

/** Плитка: подпись, большое число, пояснение. Число — пропорциональными цифрами: крупно моноширинные смотрятся рыхло. */
function Tile({
  label,
  value,
  negative = false,
  className = "",
  children,
}: {
  label: string;
  value: string;
  negative?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <div className={`rounded-xl border border-line bg-panel p-4 ${className}`}>
      <dt className="text-xs text-dim">{label}</dt>
      <dd className={`mt-1.5 text-2xl font-semibold leading-tight tracking-[-0.02em] sm:text-[28px] ${negative ? "text-rec" : ""}`}>{value}</dd>
      {children && <dd className="mt-1.5 text-xs leading-snug text-faint">{children}</dd>}
    </div>
  );
}

/** Строка «подпись — число» с пояснением под числом. */
function Line({ label, value, children }: { label: string; value: string; children?: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2.5">
      <dt className="text-dim">{label}</dt>
      <dd className="text-right">
        <span className="font-semibold tabular-nums">{value}</span>
        {children && <span className="block max-w-64 text-xs text-faint">{children}</span>}
      </dd>
    </div>
  );
}

/** Строка расчёта прибыли. expense — вычитается: показываем с минусом. */
function ProfitRow({
  label,
  month,
  d30,
  pick,
  expense = false,
  total = false,
}: {
  label: string;
  month: Profit;
  d30: Profit;
  pick: (x: Profit) => number;
  expense?: boolean;
  total?: boolean;
}) {
  const cell = (x: Profit) => {
    const v = expense ? -pick(x) : pick(x);
    return <span className={total && v < 0 ? "text-rec" : ""}>{rub(v)}</span>;
  };
  return (
    <tr className={total ? "border-t border-line-strong font-semibold" : "border-b border-line last:border-0"}>
      <th scope="row" className={`py-2 pr-3 text-left ${total ? "font-semibold" : "font-normal"}`}>
        {label}
      </th>
      <td className="whitespace-nowrap px-3 py-2 text-right">{cell(month)}</td>
      <td className="whitespace-nowrap py-2 pl-3 text-right">{cell(d30)}</td>
    </tr>
  );
}
