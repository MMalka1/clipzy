import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import LangSwitch from "@/components/LangSwitch";
import Logo from "@/components/Logo";
import growth from "@/i18n/dict/growth";
import { getLocale } from "@/i18n/server";
import { auth, authReady } from "@/lib/auth";
import { getPayment, lastPayment } from "@/lib/db";
import { reconcilePayment } from "@/lib/payments";
import { effectivePlan } from "@/lib/plan";
import Refresh from "./Refresh";

export const metadata: Metadata = { title: "Оплата — Clipzy", robots: { index: false } };

type SessionUser = { id: string; isAnonymous?: boolean | null; plan?: string; planUntil?: Date | string | null };

const primary = "inline-flex h-12 items-center rounded-xl bg-signal px-6 font-bold text-[#17140f] shadow-[0_3px_0_#17140f]";
const secondary = "inline-flex h-12 items-center rounded-xl border-2 border-fg px-6 font-semibold";

/**
 * Сюда Platega возвращает после оплаты (?p=<наш id платежа>). Тариф включает callback; если он задерживается,
 * пока платёж ждёт, страница сама спрашивает статус у Platega (reconcilePayment) — так оплата не потеряется.
 * Без ?p= показываем последний платёж этого аккаунта.
 */
export default async function PaySuccess({ searchParams }: PageProps<"/pay/success">) {
  const locale = await getLocale();
  const t = growth[locale].pay;
  const h = await headers();
  await authReady();
  let user = (await auth.api.getSession({ headers: h }))?.user as SessionUser | undefined;
  const p = (await searchParams).p;
  const pid = typeof p === "string" && /^[0-9a-f-]{36}$/i.test(p) ? p : null;

  // Не вошли (например, оплатили с телефона по QR, а начинали на компьютере) — платёж привязан к аккаунту
  if (!user || user.isAnonymous) {
    const next = pid ? `/pay/success?p=${pid}` : "/pay/success";
    return (
      <Shell title={t.loginTitle} text={t.loginText}>
        <Link href={`/login?mode=signin&next=${encodeURIComponent(next)}`} className={primary}>
          {t.signIn}
        </Link>
        <Link href="/support" className={secondary}>
          {t.support}
        </Link>
      </Shell>
    );
  }

  const asked = pid ? await getPayment(pid) : await lastPayment(user.id);
  let payment = asked?.user_id === user.id ? asked : null;
  // Callback задерживается — спрашиваем Platega сами; статус поменялся — перечитываем платёж и план
  if (payment?.status === "pending") {
    const changed = await reconcilePayment(payment).catch((e) => {
      console.error("[pay] сверка не удалась:", e instanceof Error ? e.message : e);
      return false;
    });
    if (changed) {
      payment = await getPayment(payment.id);
      user = ((await auth.api.getSession({ headers: h }))?.user as SessionUser | undefined) ?? user;
    }
  }

  const links = (
    <>
      <Link href="/app" className={primary}>
        {t.toEditor}
      </Link>
      <Link href="/profile" className={secondary}>
        {t.toProfile}
      </Link>
    </>
  );

  if (!payment) {
    return (
      <Shell title={t.notFoundTitle} text={t.notFoundText}>
        {links}
        <Link href="/support" className={secondary}>
          {t.support}
        </Link>
      </Shell>
    );
  }
  if (payment.status === "pending") {
    return (
      <Shell title={t.checkTitle} text={t.waiting} after={<Refresh />}>
        {links}
      </Shell>
    );
  }
  if (payment.status === "canceled" || payment.status === "chargeback") {
    const refunded = payment.status === "chargeback";
    return (
      <Shell title={refunded ? t.refundedTitle : t.failTitle} text={refunded ? t.refundedText : t.failText}>
        <Link href="/#pricing" className={primary}>
          {t.retry}
        </Link>
        <Link href="/support" className={secondary}>
          {t.support}
        </Link>
      </Shell>
    );
  }

  // Оплачен: показываем план, который действует сейчас (при смене тарифа он мог остаться прежним — см. payments.ts)
  const plan = effectivePlan(user);
  const planName = plan[0].toUpperCase() + plan.slice(1);
  const until = plan !== "free" && plan !== "creator" && user.planUntil ? new Date(user.planUntil) : null;
  const date = until
    ? new Intl.DateTimeFormat(locale === "ru" ? "ru-RU" : "en-US", {
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: "Europe/Moscow",
      }).format(until)
    : null;
  const text = date ? t.active(planName, date) : plan !== "free" ? t.activeNoTerm(planName) : t.paidCheck;
  return (
    <Shell title={t.successTitle} text={text}>
      {links}
    </Shell>
  );
}

function Shell({ title, text, after, children }: { title: string; text: string; after?: React.ReactNode; children: React.ReactNode }) {
  return (
    <main className="paper flex min-h-dvh flex-col">
      <header className="mx-auto flex w-full max-w-3xl items-center justify-between px-5 py-5">
        <Logo />
        <LangSwitch />
      </header>
      <div className="mx-auto w-full max-w-xl flex-1 px-5 pt-10">
        <h1 className="text-[34px] font-extrabold leading-tight tracking-[-0.03em]">{title}</h1>
        <p className="mt-4 text-[18px] leading-relaxed text-dim">{text}</p>
        {after}
        <div className="mt-8 flex flex-wrap gap-3">{children}</div>
      </div>
    </main>
  );
}
