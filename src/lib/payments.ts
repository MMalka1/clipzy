import "server-only";
import { randomUUID, timingSafeEqual } from "node:crypto";
import {
  type Payment,
  type PlanTerm,
  changePlan,
  createPayment,
  getPayment,
  hit,
  markPaymentPaid,
  recordEvent,
  reopenPayment,
  setPaymentStatus,
  setPaymentTx,
} from "./db";

/**
 * Оплата через Platega (СБП). Схема: создаём у себя платёж → Platega даёт ссылку на оплату → после оплаты шлёт
 * callback на /api/pay/callback → мы ещё раз спрашиваем статус у Platega напрямую и только тогда включаем тариф.
 * Callback не дошёл — статус спрашивает страница /pay/success (reconcilePayment).
 * Ключи — в переменных окружения PLATEGA_MERCHANT_ID и PLATEGA_SECRET (в Vercel), в коде их нет.
 */
const API = process.env.PLATEGA_API || "https://app.platega.io"; // PLATEGA_API — только для проверки на заглушке

/** Что можно купить: только тарифы на 30 дней, без автопродления. */
export const OFFERS = {
  pro: { plan: "pro", days: 30, amount: 990, title: "Clipzy Pro на 30 дней" },
  studio: { plan: "studio", days: 30, amount: 2490, title: "Clipzy Studio на 30 дней" },
} as const;
export type OfferKey = keyof typeof OFFERS;

export const paymentsEnabled = () => Boolean(process.env.PLATEGA_MERCHANT_ID && process.env.PLATEGA_SECRET);

function auth() {
  return { "X-MerchantId": process.env.PLATEGA_MERCHANT_ID ?? "", "X-Secret": process.env.PLATEGA_SECRET ?? "" };
}

function siteUrl() {
  return (process.env.NEXT_PUBLIC_SITE_URL || process.env.BETTER_AUTH_URL || "https://clipzy-red.vercel.app").replace(/\/+$/, "");
}

/**
 * Ссылка на страницу оплаты. Форма pay.platega.io без id транзакции или mh (MerchantId) в адресе уходит на /error
 * («Эта ссылка содержит ошибку или больше не работает») — недостающее дописываем сами. Чужие адреса (банк, НСПК)
 * не трогаем: лишний параметр может их сломать.
 */
export function payLink(raw: unknown, txId?: string) {
  let url: URL;
  try {
    url = new URL(String(raw ?? ""));
  } catch {
    return null;
  }
  // id бывает в пути (/p/<id>) или параметром ?id=
  const hadId = url.searchParams.has("id") || /\/p\/[0-9a-f-]{36}/i.test(url.pathname);
  const hadMh = Boolean(url.searchParams.get("mh"));
  if (/(^|\.)platega\.io$/i.test(url.hostname)) {
    if (!hadId && txId) url.searchParams.set("id", txId);
    if (!hadMh && process.env.PLATEGA_MERCHANT_ID) url.searchParams.set("mh", process.env.PLATEGA_MERCHANT_ID);
  }
  return { url: url.toString(), host: url.host, hadId, hadMh };
}

/** Создаёт платёж и возвращает ссылку на страницу оплаты Platega. */
export async function startPayment(userId: string, key: OfferKey): Promise<string> {
  const offer = OFFERS[key];
  const id = randomUUID();
  await createPayment({ id, userId, plan: offer.plan, days: offer.days, amount: offer.amount });
  const res = await fetch(`${API}/transaction/process`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...auth() },
    body: JSON.stringify({
      paymentMethod: Number(process.env.PLATEGA_METHOD || 2), // 2 — СБП / QR
      paymentDetails: { amount: offer.amount, currency: "RUB" },
      description: offer.title,
      return: `${siteUrl()}/pay/success?p=${id}`,
      failedUrl: `${siteUrl()}/pay/fail`,
      payload: id,
      // Плательщик для антифрода Platega — только наш id, без почты и имени
      metadata: { userId, userName: `clipzy:${userId}` },
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const data = (await res.json().catch(() => null)) as
    | { transactionId?: string; url?: string; redirect?: string; status?: string; message?: unknown }
    | null;
  const link = payLink(data?.url ?? data?.redirect, data?.transactionId);
  // Для разбора проблем — без самой ссылки и ключей: только что вернулось и чего в ссылке не хватало
  console.info(
    `[pay] создание: http ${res.status}, статус ${data?.status ?? "—"}, ` +
      (link ? `ссылка на ${link.host}, id ${link.hadId ? "есть" : "нет"}, mh ${link.hadMh ? "есть" : "нет"}` : "ссылки нет"),
  );
  if (!res.ok || !link) {
    // Ссылки нет — этот платёж не оплатить: не держим его «ждущим» в /admin и на /pay/success
    await setPaymentStatus(id, "canceled").catch(() => {});
    const why = typeof data?.message === "string" ? `: ${data.message.slice(0, 200)}` : "";
    throw new Error(`Platega ответила ${res.status}${why}`);
  }
  if (data?.transactionId) await setPaymentTx(id, data.transactionId);
  return link.url;
}

const same = (a: string | null, b: string) => {
  const x = Buffer.from(a ?? "");
  const y = Buffer.from(b);
  return x.length === y.length && y.length > 0 && timingSafeEqual(x, y);
};

/** Callback пришёл от Platega: она присылает наши же MerchantId и ключ в заголовках. */
export function callbackAuthentic(h: Headers) {
  return paymentsEnabled() && same(h.get("x-merchantid"), process.env.PLATEGA_MERCHANT_ID!) && same(h.get("x-secret"), process.env.PLATEGA_SECRET!);
}

type Tx = { id: string; status: string; payload?: string; paymentDetails?: { amount?: number; currency?: string } };

async function transaction(txId: string): Promise<Tx> {
  const res = await fetch(`${API}/transaction/${encodeURIComponent(txId)}`, { headers: auth(), signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`Platega: статус транзакции ${res.status}`);
  return res.json();
}

const DAY = 86400_000;

/** Цена дня тарифа: по ней дни одного тарифа пересчитываются в дни другого. */
function dayPrice(plan: string) {
  const offer = plan === "studio" ? OFFERS.studio : OFFERS.pro;
  return offer.amount / offer.days;
}

/**
 * Как оплата меняет план. Правило одно на продление и смену тарифа, оплаченные дни не сгорают:
 * - тот же тариф ещё действует — продлеваем от его конца; тарифа нет или срок вышел — days дней с сегодня;
 * - действует другой тариф — остаётся более дорогой, а дни дешёвого пересчитываются в его дни по цене дня
 *   (Pro 990 ₽ / 30, Studio 2 490 ₽ / 30, то есть день Pro ≈ 0,4 дня Studio). Перешли с Pro на Studio — Studio
 *   на 30 дней с сегодня плюс остаток Pro × 0,4. Pro, пока действует Studio, сайт купить не даёт (Studio включает
 *   всё из Pro); если такой платёж всё же подтвердился — Studio продлевается на 30 × 0,4 дня.
 * Создателя и план без срока (выдан вручную) не трогаем.
 */
function granted(cur: PlanTerm, plan: string, days: number, now = Date.now()): PlanTerm | null {
  if (cur.plan === "creator") return null;
  // Старые платежи «навсегда» (сняты с продажи в октябре 2026): если такой подтвердится, обещанное выполняем
  if (days <= 0) return { plan, until: null };
  if (cur.plan !== "free" && !cur.until) return null;
  const left = cur.plan !== "free" && cur.until ? Math.max(cur.until.getTime() - now, 0) : 0;
  const keep = left > 0 && dayPrice(cur.plan) > dayPrice(plan) ? cur.plan : plan;
  const until = now + (left * dayPrice(cur.plan) + days * DAY * dayPrice(plan)) / dayPrice(keep);
  return { plan: keep, until: new Date(Math.round(until)) };
}

/** Банк вернул деньги: снимаем ровно то, что дал этот платёж (в днях текущего тарифа); ничего не осталось — Free. */
function revoked(cur: PlanTerm, plan: string, days: number, now = Date.now()): PlanTerm | null {
  if (cur.plan === "free" || cur.plan === "creator") return null;
  if (!cur.until) return days <= 0 && cur.plan === plan ? { plan: "free", until: null } : null;
  const until = cur.until.getTime() - (days * DAY * dayPrice(plan)) / dayPrice(cur.plan);
  return until > now ? { plan: cur.plan, until: new Date(until) } : { plan: "free", until: null };
}

/**
 * Статус транзакции от Platega → наш платёж и тариф. Повторы безопасны: тариф выдаётся только при переходе
 * платежа из pending в paid и снимается только при переходе из paid в chargeback. true — платёж изменился.
 */
async function apply(tx: Tx, payment: Payment): Promise<boolean> {
  if (tx.status === "CONFIRMED") {
    const amount = Number(tx.paymentDetails?.amount);
    // Platega может включить в сумму комиссию с плательщика (1 ₽ → 1,06 ₽) — засчитываем, если пришло не меньше цены
    if (!(amount >= payment.amount - 0.005) || (tx.paymentDetails?.currency ?? "RUB") !== "RUB") {
      console.error(`[pay] сумма не совпала: ждали ${payment.amount}, пришло ${amount}`, tx.id);
      return false;
    }
    if (!(await markPaymentPaid(payment.id))) return false;
    let term;
    try {
      term = await changePlan(payment.user_id, (cur) => granted(cur, payment.plan, payment.days));
    } catch (e) {
      // Тариф не выдался (сбой базы) — платёж снова ждёт: повтор callback или сверка выдадут его ещё раз
      await reopenPayment(payment.id).catch(() => {});
      throw e;
    }
    if (!term) console.error("[pay] оплата прошла, но тариф не продлён (создатель или план без срока):", payment.user_id);
    await recordEvent("payment", payment.user_id, null).catch(() => {});
    return true;
  }
  if (tx.status === "CANCELED") return setPaymentStatus(payment.id, "canceled");
  if (tx.status === "CHARGEBACKED") {
    if (!(await setPaymentStatus(payment.id, "chargeback"))) return false;
    await changePlan(payment.user_id, (cur) => revoked(cur, payment.plan, payment.days));
    return true;
  }
  return false;
}

/**
 * Обработка callback. Тексту callback не верим: статус, сумму и наш id платежа берём из ответа Platega на прямой запрос.
 */
export async function handleCallback(body: { id?: string }) {
  if (!body?.id || !/^[0-9a-f-]{36}$/i.test(body.id)) return;
  const tx = await transaction(body.id);
  const payment = tx.payload ? await getPayment(tx.payload) : null;
  if (!payment || (payment.tx_id && payment.tx_id !== tx.id)) {
    console.error("[pay] callback по неизвестному платежу:", tx.id);
    return;
  }
  await apply(tx, payment);
}

/**
 * Callback не дошёл (сбой у Platega или у нас) — спрашиваем статус сами, тем же путём, что и callback.
 * Зовёт страница /pay/success, пока платёж ждёт: не раньше 10 с после создания (обычно успевает callback)
 * и не чаще раза в 15 с на платёж — страница перечитывается каждые несколько секунд. true — статус изменился.
 */
export async function reconcilePayment(payment: Payment): Promise<boolean> {
  if (payment.status !== "pending" || !payment.tx_id || !paymentsEnabled()) return false;
  if (Date.now() - new Date(payment.created_at ?? 0).getTime() < 10_000) return false;
  if (!(await hit(`pay:check:${payment.id}`, 1, 15))) return false;
  const tx = await transaction(payment.tx_id);
  if (tx.id !== payment.tx_id || (tx.payload && tx.payload !== payment.id)) {
    console.error("[pay] сверка: Platega вернула чужую транзакцию:", payment.tx_id);
    return false;
  }
  return apply(tx, payment);
}
