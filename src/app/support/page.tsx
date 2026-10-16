import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { Inbox, Mail, Send } from "lucide-react";
import { HandArrow, Note, PaperClip } from "@/components/Hand";
import LangSwitch from "@/components/LangSwitch";
import Logo from "@/components/Logo";
import SiteFooter from "@/components/SiteFooter";
import type { Locale } from "@/i18n/config";
import { getLocale } from "@/i18n/server";
import landing from "@/i18n/dict/landing";
import supportDict from "@/i18n/dict/support";
import { auth, authReady } from "@/lib/auth";
import { cssVars } from "@/lib/cssVars";
import { SUPPORT } from "@/lib/support";
import SupportForm from "./SupportForm";
import { PAPER_VIEWPORT } from "@/app/paper-viewport";

export const viewport = PAPER_VIEWPORT;

/** Надписи «бумаги» — только декор (aria-hidden), поэтому не в словаре страницы */
const BLANK: Record<Locale, { head: string; no: string; code: string; orForm: string }> = {
  ru: { head: "Clipzy · поддержка", no: "Бланк № 9:16", code: "Форма П-1 · Clipzy", orForm: "или заполните бланк" },
  en: { head: "Clipzy · support", no: "Form № 9:16", code: "Form S-1 · Clipzy", orForm: "or fill in the form" },
};

export async function generateMetadata(): Promise<Metadata> {
  return { title: supportDict[await getLocale()].support.metaTitle };
}

/** Поддержка: контакты и форма обращения (обращения сохраняются и видны создателю на /support/inbox). */
export default async function SupportPage() {
  const locale = await getLocale();
  const t = supportDict[locale];
  const b = BLANK[locale];
  const logoLabel = landing[locale].logoHome;

  // Почту вошедшего подставляем сами; если вход сейчас не работает — форма всё равно открывается
  let email = "";
  let creator = false;
  try {
    await authReady();
    const session = await auth.api.getSession({ headers: await headers() });
    const user = session?.user as { email?: string; isAnonymous?: boolean; plan?: string } | undefined;
    if (user && !user.isAnonymous) email = user.email ?? "";
    creator = user?.plan === "creator";
  } catch {
    // без сессии
  }

  const contacts = [
    SUPPORT.email && { href: `mailto:${SUPPORT.email}`, icon: Mail, label: t.footer.email, value: SUPPORT.email },
    SUPPORT.telegram && { href: `https://t.me/${SUPPORT.telegram}`, icon: Send, label: t.footer.telegram, value: `@${SUPPORT.telegram}` },
    SUPPORT.bot && { href: `https://t.me/${SUPPORT.bot}`, icon: Send, label: t.footer.bot, value: `@${SUPPORT.bot}` },
  ].filter(Boolean) as { href: string; icon: typeof Mail; label: string; value: string }[];

  return (
    <div className="paper flex min-h-dvh flex-col">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between gap-4 px-5 py-5">
        <Logo label={logoLabel} />
        <LangSwitch />
      </header>
      <main className="flex-1 px-5 pb-20 pt-6">
        <div className="mx-auto max-w-3xl">
          <div className="flex items-start justify-between gap-4">
            {/* слово — на вырезанном жёлтом ярлыке, как заголовки лендинга */}
            <h1 className="text-[38px] font-extrabold tracking-[-0.03em] sm:text-[48px]">
              <span className="marker marker-cut">{t.support.title}</span>
            </h1>
            {creator && (
              <Link
                href="/support/inbox"
                className="mt-3 inline-flex items-center gap-2 rounded-md border border-line-strong px-3 py-1.5 text-sm hover:bg-raised"
              >
                <Inbox className="h-4 w-4" aria-hidden="true" /> {t.support.inboxTitle}
              </Link>
            )}
          </div>
          <p className="mt-3 max-w-xl text-[17px] leading-relaxed text-dim">{t.support.lead}</p>

          <div className={`mt-10 grid gap-10 ${contacts.length ? "md:grid-cols-[1fr_1.6fr] md:gap-12" : ""}`}>
            {contacts.length > 0 && (
              <section>
                <h2 className="mb-4 font-mono text-[11px] uppercase tracking-wider text-faint">{t.support.contactsTitle}</h2>
                {/* контакты — билетики, оторванные от ленты */}
                <ul className="space-y-4">
                  {contacts.map((c, i) => (
                    <li key={c.href}>
                      <a href={c.href} className="pg-ticket group" style={cssVars({ "--i": i })}>
                        <span className="pg-ticket-ic">
                          <c.icon className="h-[18px] w-[18px] text-[#17140f]" aria-hidden="true" />
                        </span>
                        <span>
                          <span className="pg-ticket-label">{c.label}</span>
                          <span className="font-semibold group-hover:underline">{c.value}</span>
                        </span>
                      </a>
                    </li>
                  ))}
                </ul>
                {/* пометка ручкой рядом — стрелка ведёт к бланку справа; на телефоне бланк и так ниже */}
                <p className="mt-8 hidden items-start gap-1 pl-2 md:flex" aria-hidden="true">
                  <Note className="-rotate-3 text-[23px]">{b.orForm}</Note>
                  <HandArrow kind="curve" className="mt-4 h-8 w-[70px] shrink-0 rotate-[24deg]" />
                </p>
              </section>
            )}
            <section className="pg-blank">
              <span className="pg-blank-under" aria-hidden="true" />
              <div className="pg-blank-sheet px-6 pb-8 pt-7 sm:px-9 sm:pb-9 sm:pt-8">
                <span className="pg-blank-code hidden sm:block" aria-hidden="true">
                  {b.code}
                </span>
                <div className="pg-blank-head" aria-hidden="true">
                  {/* слева место под скрепку — шапку она не закрывает */}
                  <span className="pl-8 sm:pl-7">{b.head}</span>
                  <span>{b.no}</span>
                </div>
                <h2 className="mb-6 mt-5 text-[22px] font-bold tracking-[-0.01em]">{t.support.formTitle}</h2>
                <SupportForm defaultEmail={email} />
              </div>
              {/* скрепка держит бланк вместе со следующим из пачки — одна на оба листа */}
              <PaperClip className="pg-clip absolute -top-6 left-7 z-10 h-16 w-6 -rotate-6" />
            </section>
          </div>
        </div>
      </main>
      <SiteFooter logoLabel={logoLabel} />
    </div>
  );
}
