import "server-only";
import type { SQLInputValue } from "node:sqlite";
import { ensureTables, localDb, pg } from "./db";
import { OFFERS } from "./payments";

/*
 * Деньги для /admin: выручка, платящие, MRR, прибыль.
 * Выручка — оплаченные платежи (status = 'paid') по дате оплаты. Возврат банка переводит платёж из paid в chargeback,
 * а paid_at остаётся — поэтому «оплаты минус возвраты» считаются за тот же период, что и сама оплата.
 * Проверочные оплаты создателя (план creator) в выручку не идут: это его же деньги.
 * Время московское (UTC+3 круглый год, без перехода на летнее): «сегодня», «месяц» и дни графика — с полуночи по Москве.
 */

const MSK = 3 * 3600_000;
const DAY = 86400_000;

/** Полночь по Москве дня, в котором момент t, со сдвигом на shift дней. */
export function mskMidnight(t: number, shift = 0) {
  const d = new Date(t + MSK); // в UTC-полях — московские часы
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + shift) - MSK);
}

/** Начало календарного месяца по Москве. */
export function mskMonthStart(t: number) {
  const d = new Date(t + MSK);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - MSK);
}

/** Московская дата момента t: «2026-10-07». */
export const mskDay = (t: number) => new Date(t + MSK).toISOString().slice(0, 10);

const daysInMonth = (t: number) => {
  const d = new Date(t + MSK);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
};

/** Начала периодов. 7 и 30 дней — включая сегодня: с полуночи 6 и 29 дней назад, так сумма графика = выручке за 30 дней. */
export function periodStarts(now: Date) {
  const t = now.getTime();
  return { today: mskMidnight(t), week: mskMidnight(t, -6), d30: mskMidnight(t, -29), month: mskMonthStart(t) };
}

export const PERIODS = ["today", "week", "d30", "month", "all"] as const;
export type PeriodKey = (typeof PERIODS)[number];

/** revenue — оплаты минус возвраты; payments — сколько оплат осталось оплаченными; chargebacks — сколько вернул банк. */
export type PeriodMoney = { revenue: number; payments: number; chargebacks: number; chargebackSum: number };
export type PlanMoney = { plan: string; month: number; d30: number; all: number; payments: number };
export type DayMoney = { day: string; revenue: number; payments: number };
/** Действующие Pro/Studio по тарифам: оплаченные, по промокоду (оплаты после него не было), без срока. */
export type Subscribers = Record<"paid" | "trial" | "lifetime", Record<string, number>>;

export type RevenueStats = {
  now: Date;
  periods: Record<PeriodKey, PeriodMoney>;
  /** Разные люди с оплатой. */
  payers: { d30: number; all: number };
  /** Первая оплата человека или повторная. */
  firstTime: { d30: number; all: number };
  repeat: { d30: number; all: number };
  byPlan: PlanMoney[];
  /** Платёжки за 30 дней: сколько открыли и сколько оплатили. */
  checkout: { created: number; paid: number };
  /** Зарегистрированные (не гости, без создателя): всего, за 30 дней и сколько из них хоть раз платили. */
  users: { registered: number; d30: number; paying: number };
  subscribers: Subscribers;
  /** Если все действующие подписчики продлят по цене 30 дней. */
  mrr: number;
  /** Средняя выручка на платящего; null — платящих не было. */
  arppu: { d30: number | null; all: number | null };
  daily: DayMoney[];
  /** Проверочные оплаты создателя — не в выручке, показываем отдельно. */
  creatorTests: { payments: number; sum: number };
};

type Row = Record<string, unknown>;
const num = (v: unknown) => Number(v ?? 0) || 0;

/**
 * Один текст запроса на оба движка: «:имя» → $1… в Postgres и ? в SQLite.
 * Даты в SQLite храним ISO-строками (UTC, с «Z») — такие строки сравниваются по порядку как время.
 */
async function rows(sql: string, params: Record<string, Date | string | number> = {}): Promise<Row[]> {
  const values: (Date | string | number)[] = [];
  const text = sql.replace(/::?([a-z_]\w*)/gi, (m, name: string) => {
    if (m.startsWith("::")) return m; // приведение типа в Postgres, а не параметр
    if (!(name in params)) throw new Error(`[revenue] нет параметра ${name}`);
    const v = params[name];
    values.push(!pg && v instanceof Date ? v.toISOString() : v);
    return pg ? `$${values.length}` : "?";
  });
  if (pg) return (await pg.query(text, values)).rows;
  return localDb()
    .prepare(text)
    .all(...(values as SQLInputValue[])) as Row[];
}

/** payments и promo_redemptions создаёт db.ts при первом платеже или промокоде. Таблицы нет — нет и денег (DDL не дублируем). */
const seen = new Set<string>();
async function hasTable(name: string) {
  if (seen.has(name)) return true;
  const ok = pg
    ? Boolean((await pg.query("select to_regclass($1) as t", [name])).rows[0]?.t)
    : Boolean(localDb().prepare("select 1 from sqlite_master where type = 'table' and name = ?").get(name));
  if (ok) seen.add(name);
  return ok;
}

// Платёж клиента, а не проверка создателя. Аккаунт удалён (u.plan is null) — платёж всё равно клиентский
const CLIENT = "coalesce(u.plan, '') <> 'creator'";
const FROM = `from payments p left join "user" u on u.id = p.user_id`;
const since = (k: PeriodKey) => (k === "all" ? "" : ` and p.paid_at >= :${k}`);

const PERIODS_SQL = `select ${PERIODS.map(
  (k) => `
    coalesce(sum(case when p.status = 'paid'${since(k)} then p.amount end), 0) as paid_${k},
    count(case when p.status = 'paid'${since(k)} then 1 end) as n_${k},
    coalesce(sum(case when p.status = 'chargeback'${since(k)} then p.amount end), 0) as cb_${k},
    count(case when p.status = 'chargeback'${since(k)} then 1 end) as ncb_${k}`,
).join(",")},
    count(distinct case when p.status = 'paid' and p.paid_at >= :d30 then p.user_id end) as payers_d30,
    count(distinct case when p.status = 'paid' then p.user_id end) as payers_all
  ${FROM}
  where p.status in ('paid', 'chargeback') and p.paid_at <= :now and ${CLIENT}`;

const BY_PLAN_SQL = `select p.plan as plan,
    coalesce(sum(case when p.paid_at >= :month then p.amount end), 0) as rev_month,
    coalesce(sum(case when p.paid_at >= :d30 then p.amount end), 0) as rev_d30,
    coalesce(sum(p.amount), 0) as rev_total,
    count(*) as n
  ${FROM}
  where p.status = 'paid' and p.paid_at <= :now and ${CLIENT}
  group by p.plan`;

// Первая оплата человека — самая ранняя из оставшихся оплаченными; остальные — повторные
const FIRST_SQL = `select
    count(case when x.rn = 1 then 1 end) as first_all,
    count(case when x.rn > 1 then 1 end) as repeat_all,
    count(case when x.rn = 1 and x.paid_at >= :d30 then 1 end) as first_d30,
    count(case when x.rn > 1 and x.paid_at >= :d30 then 1 end) as repeat_d30
  from (select p.paid_at, row_number() over (partition by p.user_id order by p.paid_at, p.id) as rn
    ${FROM}
    where p.status = 'paid' and p.paid_at <= :now and ${CLIENT}) x`;

/*
 * Открытые платёжки: без тех, где Platega не дала транзакцию (ответила ошибкой или не ответила — startPayment
 * отменяет платёж или он так и ждёт без tx_id): страницы оплаты человек не видел, в знаменатель их не берём.
 * Оплаченная — и та, что банк потом вернул: до оплаты человек дошёл.
 */
const CHECKOUT_SQL = `select count(*) as created, count(case when p.status in ('paid', 'chargeback') then 1 end) as paid
  ${FROM}
  where p.created_at >= :d30 and p.created_at <= :now and ${CLIENT}
    and (p.tx_id is not null or p.status in ('paid', 'chargeback'))`;

// День по Москве: в Postgres — через часовой пояс, в SQLite — сдвигом на 3 часа (ISO-строка в UTC)
const DAY_EXPR = () =>
  pg ? "to_char(p.paid_at at time zone 'Europe/Moscow', 'YYYY-MM-DD')" : "strftime('%Y-%m-%d', p.paid_at, '+3 hours')";
const DAILY_SQL = () => `select ${DAY_EXPR()} as day, sum(p.amount) as revenue, count(*) as n
  ${FROM}
  where p.status = 'paid' and p.paid_at >= :d30 and p.paid_at <= :now and ${CLIENT}
  group by 1`;

const CREATOR_SQL = `select count(*) as n, coalesce(sum(p.amount), 0) as total
  from payments p join "user" u on u.id = p.user_id
  where u.plan = 'creator' and p.status = 'paid' and p.paid_at <= :now`;

// Хоть одна оплата, которая осталась оплаченной
const PAID_EVER = `exists (select 1 from payments p where p.user_id = u.id and p.status = 'paid' and p.paid_at <= :now)`;

const USERS_SQL = (paidEver: string) => `select count(*) as registered,
    count(case when u."createdAt" >= :d30 then 1 end) as fresh,
    count(case when ${paidEver} then 1 end) as paying
  from "user" u
  where not coalesce(u."isAnonymous", false) and coalesce(u.plan, '') <> 'creator' and u."createdAt" <= :now`;

/*
 * Кто сейчас на Pro/Studio и почему. Оплаченный — есть оплата, после которой промокод не включали:
 * промокод включается только на Free или после конца срока, значит после него тариф дала уже не оплата.
 * Без срока — выдан вручную или куплен «навсегда» (раньше такое продавали); в MRR не идёт.
 */
const SUBSCRIBERS_SQL = (paid: string) => `select x.plan as plan, x.kind as kind, count(*) as n
  from (select u.plan as plan,
      case when u."planUntil" is null then 'lifetime' when ${paid} then 'paid' else 'trial' end as kind
    from "user" u
    where u.plan in ('pro', 'studio') and (u."planUntil" is null or u."planUntil" > :now)) x
  group by x.plan, x.kind`;
const PAID_AFTER_PROMO = (promo: boolean) =>
  `exists (select 1 from payments p where p.user_id = u.id and p.status = 'paid' and p.paid_at <= :now${
    promo ? " and not exists (select 1 from promo_redemptions r where r.user_id = u.id and r.created_at >= p.paid_at)" : ""
  })`;

const zeroPeriod = (): PeriodMoney => ({ revenue: 0, payments: 0, chargebacks: 0, chargebackSum: 0 });

/** Цена 30 дней тарифа — для MRR. Тарифа нет в продаже — 0. */
function price30(plan: string) {
  const offer = Object.values(OFFERS).find((o) => o.plan === plan);
  return offer ? (offer.amount * 30) / offer.days : 0;
}

/** Всё о деньгах на момент now (по умолчанию — сейчас). */
export async function revenueStats(now = new Date()): Promise<RevenueStats> {
  const starts = periodStarts(now);
  const params = { now, ...starts };
  const payments = await hasTable("payments");
  const promo = await hasTable("promo_redemptions");

  const stats: RevenueStats = {
    now,
    periods: Object.fromEntries(PERIODS.map((k) => [k, zeroPeriod()])) as Record<PeriodKey, PeriodMoney>,
    payers: { d30: 0, all: 0 },
    firstTime: { d30: 0, all: 0 },
    repeat: { d30: 0, all: 0 },
    byPlan: [],
    checkout: { created: 0, paid: 0 },
    users: { registered: 0, d30: 0, paying: 0 },
    subscribers: { paid: {}, trial: {}, lifetime: {} },
    mrr: 0,
    arppu: { d30: null, all: null },
    daily: [],
    creatorTests: { payments: 0, sum: 0 },
  };

  // Запросы по очереди: в пуле Neon 5 соединений, а страница /admin параллельно читает воронку и платежи
  const [u] = await rows(USERS_SQL(payments ? PAID_EVER : "false"), params);
  stats.users = { registered: num(u?.registered), d30: num(u?.fresh), paying: num(u?.paying) };

  for (const r of await rows(SUBSCRIBERS_SQL(payments ? PAID_AFTER_PROMO(promo) : "false"), params)) {
    const kind = String(r.kind) as keyof Subscribers;
    if (stats.subscribers[kind]) stats.subscribers[kind][String(r.plan)] = num(r.n);
  }
  stats.mrr = Object.entries(stats.subscribers.paid).reduce((sum, [plan, n]) => sum + n * price30(plan), 0);

  const byDay = new Map<string, Row>();
  if (payments) {
    const [p] = await rows(PERIODS_SQL, params);
    for (const k of PERIODS) {
      stats.periods[k] = {
        revenue: num(p?.[`paid_${k}`]),
        payments: num(p?.[`n_${k}`]),
        chargebacks: num(p?.[`ncb_${k}`]),
        chargebackSum: num(p?.[`cb_${k}`]),
      };
    }
    stats.payers = { d30: num(p?.payers_d30), all: num(p?.payers_all) };

    const [f] = await rows(FIRST_SQL, params);
    stats.firstTime = { d30: num(f?.first_d30), all: num(f?.first_all) };
    stats.repeat = { d30: num(f?.repeat_d30), all: num(f?.repeat_all) };

    stats.byPlan = (await rows(BY_PLAN_SQL, params)).map((r) => ({
      plan: String(r.plan),
      month: num(r.rev_month),
      d30: num(r.rev_d30),
      all: num(r.rev_total),
      payments: num(r.n),
    }));

    const [c] = await rows(CHECKOUT_SQL, params);
    stats.checkout = { created: num(c?.created), paid: num(c?.paid) };

    for (const r of await rows(DAILY_SQL(), params)) byDay.set(String(r.day), r);

    const [t] = await rows(CREATOR_SQL, params);
    stats.creatorTests = { payments: num(t?.n), sum: num(t?.total) };
  }

  // Pro и Studio — всегда, даже без оплат; другие тарифы (старые) — если по ним были деньги. Больше денег — выше
  for (const plan of ["pro", "studio"]) {
    if (!stats.byPlan.some((x) => x.plan === plan)) stats.byPlan.push({ plan, month: 0, d30: 0, all: 0, payments: 0 });
  }
  stats.byPlan.sort((a, b) => b.all - a.all || a.plan.localeCompare(b.plan));

  stats.arppu = {
    d30: stats.payers.d30 ? stats.periods.d30.revenue / stats.payers.d30 : null,
    all: stats.payers.all ? stats.periods.all.revenue / stats.payers.all : null,
  };
  stats.daily = Array.from({ length: 30 }, (_, i) => {
    const day = mskDay(starts.d30.getTime() + i * DAY);
    const r = byDay.get(day);
    return { day, revenue: num(r?.revenue), payments: num(r?.n) };
  });
  return stats;
}

/* ——— Расходы и прибыль: комиссию, налог и постоянные расходы сайт не знает — их вводит создатель на /admin ——— */
export type Costs = {
  /** Комиссия Platega, % от оплаты. */
  feePct: number;
  /** Налог, % от выручки. */
  taxPct: number;
  /** Постоянные расходы в месяц, ₽: сервер, домен, сервисы. */
  fixedMonthly: number;
  /** false — ещё ни разу не сохраняли: прибыль неточная. */
  saved: boolean;
};

const SETTINGS = {
  pg: ["create table if not exists admin_settings (key text primary key, value text not null, updated_at timestamptz not null default now())"],
  sqlite: ["create table if not exists admin_settings (key text primary key, value text not null, updated_at text not null)"],
};
const COSTS_KEY = "costs";
export const COST_LIMITS = { pct: 50, fixed: 10_000_000 } as const;

/** Число из формы: «3,5», «12 000», пусто — 0. null — не число. */
function formNumber(v: unknown): number | null {
  const s = String(v ?? "")
    .replace(/[\s  %₽]/g, "")
    .replace(",", ".");
  if (!s) return 0;
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  return Number(s);
}

/** Проверка формы расходов. Проценты — до сотых, рубли — целые. */
export function parseCosts(input: { fee: unknown; tax: unknown; fixed: unknown }):
  | { ok: true; costs: Omit<Costs, "saved"> }
  | { ok: false; error: "fee" | "tax" | "fixed" } {
  const fee = formNumber(input.fee);
  if (fee === null || fee > COST_LIMITS.pct) return { ok: false, error: "fee" };
  const tax = formNumber(input.tax);
  if (tax === null || tax > COST_LIMITS.pct) return { ok: false, error: "tax" };
  const fixed = formNumber(input.fixed);
  if (fixed === null || fixed > COST_LIMITS.fixed) return { ok: false, error: "fixed" };
  const pct = (x: number) => Math.round(x * 100) / 100;
  return { ok: true, costs: { feePct: pct(fee), taxPct: pct(tax), fixedMonthly: Math.round(fixed) } };
}

export async function getCosts(): Promise<Costs> {
  await ensureTables("admin_settings", SETTINGS);
  const q = "select value from admin_settings where key = %1";
  const row = (pg ? (await pg.query(q.replace("%1", "$1"), [COSTS_KEY])).rows[0] : localDb().prepare(q.replace("%1", "?")).get(COSTS_KEY)) as
    | { value?: string }
    | undefined;
  const empty: Costs = { feePct: 0, taxPct: 0, fixedMonthly: 0, saved: false };
  if (!row?.value) return empty;
  try {
    // Сохранённое тоже проверяем: руками поправленная строка в базе не должна ломать страницу
    const v = JSON.parse(row.value) as Record<string, unknown>;
    const parsed = parseCosts({ fee: v.feePct, tax: v.taxPct, fixed: v.fixedMonthly });
    return parsed.ok ? { ...parsed.costs, saved: true } : empty;
  } catch {
    return empty;
  }
}

export async function saveCosts(c: Omit<Costs, "saved">) {
  await ensureTables("admin_settings", SETTINGS);
  const value = JSON.stringify({ feePct: c.feePct, taxPct: c.taxPct, fixedMonthly: c.fixedMonthly });
  const q = `insert into admin_settings (key, value, updated_at) values (%1, %2, %3)
    on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at`;
  if (pg) await pg.query(q.replace("%1", "$1").replace("%2", "$2").replace("%3", "$3"), [COSTS_KEY, value, new Date()]);
  else localDb().prepare(q.replace("%1", "?").replace("%2", "?").replace("%3", "?")).run(COSTS_KEY, value, new Date().toISOString());
}

/** Постоянные расходы за days дней с полуночи from: каждый день — сумма в месяц ÷ число дней в его месяце. */
export function fixedShare(monthly: number, from: Date, days: number) {
  let sum = 0;
  for (let i = 0; i < days; i++) sum += monthly / daysInMonth(from.getTime() + i * DAY);
  return sum;
}

export type Profit = { revenue: number; fee: number; tax: number; fixed: number; profit: number; days: number; monthDays: number };

/**
 * Прибыль = выручка − комиссия (% от выручки) − налог (% от выручки) − доля постоянных расходов за дни периода.
 * Каждая часть округлена до рубля, так что строки на странице сходятся до рубля.
 */
export function profitFor(revenue: number, costs: Costs, fixed: number, days: number, monthDays: number): Profit {
  const fee = Math.round((revenue * costs.feePct) / 100);
  const tax = Math.round((revenue * costs.taxPct) / 100);
  const f = Math.round(fixed);
  return { revenue, fee, tax, fixed: f, profit: revenue - fee - tax - f, days, monthDays };
}

/** Прибыль за этот месяц (сегодня — целым днём) и за 30 дней. */
export function profits(stats: RevenueStats, costs: Costs) {
  const t = stats.now.getTime();
  const start = mskMonthStart(t);
  const monthDays = daysInMonth(t);
  const elapsed = Math.round((mskMidnight(t).getTime() - start.getTime()) / DAY) + 1;
  const from30 = mskMidnight(t, -29);
  return {
    month: profitFor(stats.periods.month.revenue, costs, fixedShare(costs.fixedMonthly, start, elapsed), elapsed, monthDays),
    d30: profitFor(stats.periods.d30.revenue, costs, fixedShare(costs.fixedMonthly, from30, 30), 30, 30),
  };
}
