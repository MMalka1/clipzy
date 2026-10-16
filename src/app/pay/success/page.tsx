import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import LangSwitch from "@/components/LangSwitch";
import { PAPER_VIEWPORT } from "@/app/paper-viewport";
import Logo from "@/components/Logo";
import type { Locale } from "@/i18n/config";
import growth from "@/i18n/dict/growth";
import { getLocale } from "@/i18n/server";
import { auth, authReady } from "@/lib/auth";
import { getPayment, lastPayment } from "@/lib/db";
import { reconcilePayment } from "@/lib/payments";
import { effectivePlan } from "@/lib/plan";
import Receipt, { PenNote, type ReceiptMark } from "../Receipt";
import Refresh from "./Refresh";

export const metadata: Metadata = { title: "Оплата — Clipzy", robots: { index: false } };
export const viewport = PAPER_VIEWPORT;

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
      <Shell locale={locale} title={t.loginTitle} text={t.loginText}>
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
      <Shell locale={locale} title={t.notFoundTitle} text={t.notFoundText}>
        {links}
        <Link href="/support" className={secondary}>
          {t.support}
        </Link>
      </Shell>
    );
  }
  // На чеке — короткий номер платежа: по нему поддержка найдёт оплату
  const code = payment.id.slice(0, 8).toUpperCase();
  if (payment.status === "pending") {
    return (
      <Shell locale={locale} title={t.checkTitle} text={t.waiting} after={<Refresh />} mark="waiting" code={code}>
        {links}
      </Shell>
    );
  }
  if (payment.status === "canceled" || payment.status === "chargeback") {
    const refunded = payment.status === "chargeback";
    return (
      <Shell
        locale={locale}
        title={refunded ? t.refundedTitle : t.failTitle}
        text={refunded ? t.refundedText : t.failText}
        mark={refunded ? "refunded" : "failed"}
        code={code}
        note={refunded ? undefined : <PenNote locale={locale} kind="failed" />}
      >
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
    <Shell locale={locale} title={t.successTitle} text={text} mark="paid" code={code} note={<PenNote locale={locale} kind="paid" />}>
      {links}
    </Shell>
  );
}

/** Страница оплаты — чек на столе (см. ../Receipt): штамп банка, когда есть что штамповать */
function Shell({
  locale,
  title,
  text,
  after,
  mark,
  code,
  note,
  children,
}: {
  locale: Locale;
  title: string;
  text: string;
  after?: React.ReactNode;
  mark?: ReceiptMark;
  code?: string;
  note?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <main className="paper flex min-h-dvh flex-col">
      <header className="mx-auto flex w-full max-w-3xl items-center justify-between px-5 py-5">
        <Logo />
        <LangSwitch />
      </header>
      <div className="mx-auto w-full max-w-xl flex-1 px-4 pb-20 pt-10 min-[380px]:px-5">
        <Receipt locale={locale} title={title} text={text} after={after} mark={mark} code={code} note={note}>
          {children}
        </Receipt>
      </div>
    </main>
  );
}
