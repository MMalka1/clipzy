import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import type { Locale } from "@/i18n/config";
import notifyText from "@/i18n/dict/notify";
import { type MailTarget, claimMail, clipsWaiting, mailOptedOut, plansEndingBetween, releaseMail } from "./db";
import { sendMail } from "./mail";
import { SITE_URL } from "./support";

/**
 * Письма-напоминания. Каждое — один раз (mail_log в db.ts: письмо «занимаем» до отправки и освобождаем, если
 * почта отказала). Пишем только зарегистрированным с подтверждённой настоящей почтой, кто не отписался.
 *  — welcome: после подтверждения почты (или сразу — при входе через Google, там почта уже подтверждена);
 *  — expiry: платный план кончается в ближайшие сутки (рассылка раз в день, /api/cron/mail);
 *  — clips: видео обработано 1–3 суток назад, а человек ничего не скачал (не чаще раза в неделю).
 * Напоминания — по-русски: язык человека сайт не хранит (приветствие — на языке страницы регистрации).
 * У Яндекса на бесплатном ящике лимит писем в сутки — поэтому за один запуск не больше PER_RUN писем
 */
const PER_RUN = 120;
const HOUR = 3600_000;

const sign = (userId: string) =>
  createHmac("sha256", `clipzy-unsubscribe:${process.env.BETTER_AUTH_SECRET ?? "dev"}`).update(userId).digest("hex").slice(0, 32);

/**
 * Ссылки отписки: page — страница с кнопкой (по одному открытию не отписываем — ссылки открывают и антиспамы),
 * post — отписка в один клик из почтовика (POST /api/mail/unsubscribe)
 */
export function unsubscribeUrl(userId: string) {
  const q = `u=${encodeURIComponent(userId)}&t=${sign(userId)}`;
  return { page: `${SITE_URL}/unsubscribe?${q}`, post: `${SITE_URL}/api/mail/unsubscribe?${q}` };
}

/** Подпись ссылки отписки верна. */
export function unsubscribeOk(userId: unknown, token: unknown): userId is string {
  if (typeof userId !== "string" || typeof token !== "string" || !userId || userId.length > 100) return false;
  const want = Buffer.from(sign(userId));
  const got = Buffer.from(token);
  return want.length === got.length && timingSafeEqual(want, got);
}

const planTitle = (plan: string) => (plan === "studio" ? "Studio" : "Pro");

/** Приветствие новому аккаунту — один раз за всю жизнь аккаунта. Ошибки не роняют регистрацию. */
export async function sendWelcome(user: { id: string; email?: string | null; name?: string | null }, locale: Locale = "ru") {
  const email = user.email ?? "";
  if (!email || email.endsWith(".invalid")) return;
  try {
    if (await mailOptedOut(user.id)) return;
    if (!(await claimMail(user.id, "welcome"))) return;
    const t = notifyText[locale].welcome;
    try {
      await sendMail(email, t.subject, t.text(user.name?.trim().slice(0, 40) ?? ""), {
        title: t.title,
        link: `${SITE_URL}/app`,
        button: t.button,
        preheader: t.preheader,
        locale,
        unsubscribe: unsubscribeUrl(user.id),
      });
    } catch (e) {
      await releaseMail(user.id, "welcome");
      throw e;
    }
  } catch (e) {
    console.error("[notify] приветствие не отправлено:", e instanceof Error ? e.message : e);
  }
}

/** Приветствие — после ответа на запрос (регистрация не ждёт почту); вне запроса Next — сразу */
export function welcomeLater(user: { id: string; email?: string | null; name?: string | null }, locale: Locale = "ru") {
  try {
    after(() => sendWelcome(user, locale));
  } catch {
    void sendWelcome(user, locale);
  }
}

/** Отправить одно письмо со «занятием»: уже было — пропуск, почта отказала — освобождаем. true — ушло */
async function once(u: MailTarget, kind: string, ref: string, send: () => Promise<void>): Promise<boolean> {
  if (!(await claimMail(u.id, kind, ref))) return false;
  try {
    await send();
    return true;
  } catch (e) {
    await releaseMail(u.id, kind, ref);
    console.error(`[notify] ${kind} для ${u.id} не отправлено:`, e instanceof Error ? e.message : e);
    return false;
  }
}

/** Рассылка напоминаний (раз в день). Возвращает, сколько каких писем ушло. */
export async function runReminders(now = Date.now()): Promise<{ expiry: number; clips: number }> {
  const t = notifyText.ru;
  const date = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", timeZone: "Europe/Moscow" });
  let sent = 0;
  const out = { expiry: 0, clips: 0 };

  // Срок кончается в ближайшие 12–36 часов: рассылка раз в сутки — так каждый срок попадёт ровно в один запуск
  for (const u of await plansEndingBetween(new Date(now + 12 * HOUR), new Date(now + 36 * HOUR), PER_RUN)) {
    if (sent >= PER_RUN || !u.until) break;
    const plan = planTitle(u.plan);
    const ok = await once(u, "expiry", u.until.toISOString(), () =>
      sendMail(u.email, t.expiry.subject(plan), t.expiry.text(plan), {
        title: t.expiry.title(plan, date.format(u.until!)),
        link: `${SITE_URL}/profile#plan`,
        button: t.expiry.button(plan),
        note: t.expiry.note,
        preheader: t.expiry.preheader,
        unsubscribe: unsubscribeUrl(u.id),
      }),
    );
    if (ok) {
      sent++;
      out.expiry++;
    }
  }

  // Видео обработано 1–3 суток назад, а скачиваний после этого не было
  for (const u of await clipsWaiting(new Date(now - 72 * HOUR), new Date(now - 24 * HOUR), PER_RUN - sent)) {
    if (sent >= PER_RUN) break;
    const ref = (u.at ?? new Date(now)).toISOString().slice(0, 10);
    const ok = await once(u, "clips", ref, () =>
      sendMail(u.email, t.clips.subject, t.clips.text, {
        title: t.clips.title,
        link: `${SITE_URL}/app`,
        button: t.clips.button,
        preheader: t.clips.preheader,
        unsubscribe: unsubscribeUrl(u.id),
      }),
    );
    if (ok) {
      sent++;
      out.clips++;
    }
  }
  return out;
}
