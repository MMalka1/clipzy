import type { Metadata } from "next";
import { headers } from "next/headers";
import LangSwitch from "@/components/LangSwitch";
import LegalLinks from "@/components/LegalLinks";
import Logo from "@/components/Logo";
import profile from "@/i18n/dict/profile";
import { getLocale } from "@/i18n/server";
import { auth, authReady } from "@/lib/auth";
import { type UsageSummary, usageFor } from "@/lib/usage";
import ProfileView from "./ProfileView";
import { PAPER_VIEWPORT } from "@/app/paper-viewport";

export const viewport = PAPER_VIEWPORT;

export async function generateMetadata(): Promise<Metadata> {
  return { title: profile[await getLocale()].metaTitle };
}

/** Тариф и расход — на сервере, из копии расхода в базе: браузеру ничего догружать не нужно. */
async function loadUsage(): Promise<UsageSummary | null> {
  // headers() — вне try: по этому вызову Next.js помечает страницу динамической, перехватывать его нельзя
  const h = await headers();
  try {
    await authReady();
    const session = await auth.api.getSession({ headers: h });
    const user = session?.user as
      | { id: string; isAnonymous?: boolean | null; plan?: string; planUntil?: Date | string | null }
      | undefined;
    return user && !user.isAnonymous ? await usageFor(user) : null;
  } catch (e) {
    // Профиль должен открываться и без лимитов
    console.error("[profile] лимиты не загрузились:", e instanceof Error ? e.message : e);
    return null;
  }
}

export default async function ProfilePage() {
  const usage = await loadUsage();
  return (
    <main className="paper flex min-h-dvh flex-col">
      <header className="mx-auto flex w-full max-w-3xl items-center justify-between px-5 py-5">
        <Logo />
        <LangSwitch />
      </header>
      <div className="mx-auto w-full max-w-3xl flex-1 px-5 pb-12 pt-4">
        <ProfileView usage={usage} />
      </div>
      <LegalLinks className="px-5 pb-8" />
    </main>
  );
}
