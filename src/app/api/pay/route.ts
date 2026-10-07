import { headers } from "next/headers";
import growth from "@/i18n/dict/growth";
import { getLocale } from "@/i18n/server";
import { auth, authReady } from "@/lib/auth";
import { clientIp, hit } from "@/lib/db";
import { OFFERS, type OfferKey, paymentsEnabled, startPayment } from "@/lib/payments";
import { effectivePlan } from "@/lib/plan";

/** Начать оплату: создаём платёж и отдаём ссылку на страницу оплаты Platega. Только для своего аккаунта (не гостя). */
export async function POST(request: Request) {
  const locale = await getLocale();
  const t = growth[locale].pay;
  const h = await headers();
  await authReady();
  const session = await auth.api.getSession({ headers: h });
  const user = session?.user as
    | { id: string; isAnonymous?: boolean | null; plan?: string; planUntil?: Date | string | null }
    | undefined;
  if (!user || user.isAnonymous) return Response.json({ error: t.login }, { status: 401 });
  // План без срока (выдан вручную) — покупать нечего (создатель может платить: так проверяем оплату, план ему не меняется)
  if (user.plan && user.plan !== "free" && user.plan !== "creator" && !user.planUntil) {
    return Response.json({ error: t.already }, { status: 409 });
  }
  const body = (await request.json().catch(() => null)) as { offer?: string } | null;
  const key = body?.offer ?? "pro";
  if (!Object.hasOwn(OFFERS, key)) return Response.json({ error: t.failed }, { status: 400 });
  // Pro поверх действующего Studio не продаём: Studio уже включает всё из Pro (правило смены тарифа — в payments.ts)
  if (key === "pro" && effectivePlan(user) === "studio" && user.planUntil) {
    const date = new Intl.DateTimeFormat(locale === "ru" ? "ru-RU" : "en-US", {
      day: "numeric",
      month: "long",
      timeZone: "Europe/Moscow",
    }).format(new Date(user.planUntil));
    return Response.json({ error: t.studioActive(date) }, { status: 409 });
  }
  if (!paymentsEnabled()) return Response.json({ error: t.soon }, { status: 503 });
  if (!(await hit(`pay:u:${user.id}`, 10, 3600)) || !(await hit(`pay:ip:${clientIp(h)}`, 30, 3600))) {
    return Response.json({ error: t.tooMany }, { status: 429 });
  }
  try {
    return Response.json({ url: await startPayment(user.id, key as OfferKey) });
  } catch (e) {
    console.error("[pay] не удалось создать платёж:", e instanceof Error ? e.message : e);
    return Response.json({ error: t.failed }, { status: 502 });
  }
}
