"use client";

import Link from "next/link";
import { useLocale } from "@/i18n/client";
import supportDict from "@/i18n/dict/support";

/**
 * Документы и поддержка — на каждой странице, где нет большого подвала (вход, редактор, профиль).
 * Платёжный провайдер требует, чтобы соглашение и политика были доступны постоянно.
 */
export default function LegalLinks({ className = "" }: { className?: string }) {
  const t = supportDict[useLocale()].footer;
  // На сенсорном экране у ссылки — полоса нажатия в 44px по высоте (сам текст тот же)
  const link = "hover:text-fg hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center";
  return (
    <nav aria-label={t.docs} className={`flex flex-wrap justify-center gap-x-5 gap-y-1 text-xs text-dim pointer-coarse:gap-y-0 ${className}`}>
      <Link href="/terms" className={link}>
        {t.terms}
      </Link>
      <Link href="/privacy" className={link}>
        {t.privacy}
      </Link>
      <Link href="/support" className={link}>
        {t.support}
      </Link>
    </nav>
  );
}
