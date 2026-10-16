import type { Metadata } from "next";
import Link from "next/link";
import LangSwitch from "@/components/LangSwitch";
import { PAPER_VIEWPORT } from "@/app/paper-viewport";
import Logo from "@/components/Logo";
import growth from "@/i18n/dict/growth";
import { getLocale } from "@/i18n/server";
import Receipt, { PenNote } from "../Receipt";

export const metadata: Metadata = { title: "Оплата — Clipzy", robots: { index: false } };
export const viewport = PAPER_VIEWPORT;

/** Сюда Platega возвращает, если оплата не прошла. Чек с красным штампом «не прошло» и пометкой ручкой. */
export default async function PayFail() {
  const locale = await getLocale();
  const t = growth[locale].pay;
  return (
    <main className="paper flex min-h-dvh flex-col">
      <header className="mx-auto flex w-full max-w-3xl items-center justify-between px-5 py-5">
        <Logo />
        <LangSwitch />
      </header>
      <div className="mx-auto w-full max-w-xl flex-1 px-4 pb-20 pt-10 min-[380px]:px-5">
        <Receipt locale={locale} title={t.failTitle} text={t.failText} mark="failed" note={<PenNote locale={locale} kind="failed" />}>
          <Link href="/#pricing" className="inline-flex h-12 items-center rounded-xl bg-signal px-6 font-bold text-[#17140f] shadow-[0_3px_0_#17140f]">
            {t.retry}
          </Link>
          <Link href="/support" className="inline-flex h-12 items-center rounded-xl border-2 border-fg px-6 font-semibold">
            {t.support}
          </Link>
        </Receipt>
      </div>
    </main>
  );
}
