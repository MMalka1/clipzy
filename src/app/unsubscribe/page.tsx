import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PAPER_VIEWPORT } from "@/app/paper-viewport";
import LangSwitch from "@/components/LangSwitch";
import Logo from "@/components/Logo";
import notify from "@/i18n/dict/notify";
import { getLocale } from "@/i18n/server";
import { mailOptedOut, setMailOptOut } from "@/lib/db";
import { unsubscribeOk } from "@/lib/notify";

export const viewport = PAPER_VIEWPORT;

export async function generateMetadata(): Promise<Metadata> {
  return { title: notify[await getLocale()].unsub.metaTitle, robots: { index: false, follow: false }, referrer: "no-referrer" };
}

/** Отписка и подписка обратно — кнопкой (формой), а не открытием ссылки: письма открывают и антиспам-сканеры */
async function change(formData: FormData) {
  "use server";
  const u = formData.get("u");
  const t = formData.get("t");
  if (!unsubscribeOk(u, t)) redirect("/unsubscribe");
  const out = formData.get("out") === "1";
  await setMailOptOut(u, out);
  redirect(`/unsubscribe?u=${encodeURIComponent(u)}&t=${encodeURIComponent(String(t))}&done=${out ? "out" : "in"}`);
}

/** Страница из ссылки «Отписаться от напоминаний» в письме: лист бумаги со скотчем и одной кнопкой. */
export default async function Unsubscribe({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const t = notify[await getLocale()].unsub;
  const q = await searchParams;
  const ok = unsubscribeOk(q.u, q.t);
  const done = q.done === "out" || q.done === "in" ? q.done : null;
  const out = ok ? await mailOptedOut(q.u as string) : false;

  return (
    <main className="paper flex min-h-dvh flex-col">
      <header className="mx-auto flex w-full max-w-3xl items-center justify-between px-5 py-5">
        <Logo />
        <LangSwitch />
      </header>
      <div className="mx-auto w-full max-w-md flex-1 px-4 pb-20 pt-12 min-[380px]:px-5">
        <section className="relative rotate-[-0.5deg] rounded-sm bg-panel px-7 pb-8 pt-9 shadow-[0_1px_2px_rgba(60,40,10,0.14),0_20px_50px_-30px_rgba(60,40,10,0.5)]">
          <span className="tape -top-3.5 left-1/2 -ml-12 -rotate-2" aria-hidden="true" />
          {!ok ? (
            <>
              <h1 className="text-[22px] font-extrabold leading-tight tracking-[-0.02em]">{t.title}</h1>
              <p className="mt-3 text-dim">{t.bad}</p>
              <Link href="/support" className="mt-6 inline-flex h-11 items-center rounded-full bg-fg px-5 text-sm font-semibold text-ink">
                {t.support}
              </Link>
            </>
          ) : out ? (
            <>
              <h1 className="text-[22px] font-extrabold leading-tight tracking-[-0.02em]">{t.done}</h1>
              <p className="mt-3 text-dim">{t.doneText}</p>
              <form action={change} className="mt-6 flex flex-wrap gap-3">
                <input type="hidden" name="u" value={String(q.u)} />
                <input type="hidden" name="t" value={String(q.t)} />
                <input type="hidden" name="out" value="0" />
                <button className="h-11 cursor-pointer rounded-full border border-line-strong px-5 text-sm font-semibold hover:bg-raised">
                  {t.back}
                </button>
                <Link href="/" className="inline-flex h-11 items-center rounded-full bg-fg px-5 text-sm font-semibold text-ink">
                  {t.home}
                </Link>
              </form>
            </>
          ) : (
            <>
              <h1 className="text-[22px] font-extrabold leading-tight tracking-[-0.02em]">{t.title}</h1>
              <p className="mt-3 text-dim">{done === "in" ? t.backDone : t.text}</p>
              <form action={change} className="mt-6 flex flex-wrap gap-3">
                <input type="hidden" name="u" value={String(q.u)} />
                <input type="hidden" name="t" value={String(q.t)} />
                <input type="hidden" name="out" value="1" />
                <button className="h-11 cursor-pointer rounded-full bg-fg px-5 text-sm font-semibold text-ink">{t.button}</button>
                <Link href="/" className="inline-flex h-11 items-center rounded-full border border-line-strong px-5 text-sm font-semibold">
                  {t.home}
                </Link>
              </form>
            </>
          )}
        </section>
      </div>
    </main>
  );
}
