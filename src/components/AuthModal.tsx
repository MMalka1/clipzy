"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { useLocale } from "@/i18n/client";
import auth from "@/i18n/dict/auth";
import AuthForm, { type Providers } from "./AuthForm";
import { LogoIcon } from "./Logo";

/** Регистрация прямо в редакторе — чтобы не потерять открытый проект. */
export default function AuthModal({
  reason,
  onClose,
  onSuccess,
}: {
  reason: string;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const [providers, setProviders] = useState<Providers | null>(null);
  const locale = useLocale();
  const t = auth[locale].modal;
  const p = auth[locale].pass;

  useEffect(() => {
    fetch("/api/auth-providers")
      .then((r) => r.json())
      .then(setProviders)
      .catch(() => setProviders({ google: false, telegram: false, telegramBot: null, mail: true }));
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t.label}
      className="fixed inset-0 z-50 flex justify-center overflow-y-auto overscroll-contain bg-black/70 p-4 backdrop-blur-sm min-[380px]:p-5"
    >
      {/* my-auto, а не items-center: форма выше экрана телефона — тогда она начинается сверху и прокручивается,
          а не обрезается сверху вместе с заголовком и крестиком.
          Форма — на том же пропуске, что на странице входа: щель под шнурок, красная линия, корешок с компостером */}
      <div className="paper-tokens pg-pass my-auto w-full max-w-sm">
        <span className="pg-pass-paper" aria-hidden="true" />
        <span className="pg-pass-slot" aria-hidden="true" />
        <div className="pg-pass-head" aria-hidden="true">
          <span className="flex items-center gap-2.5">
            <LogoIcon className="h-6 w-6" />
            {p.title}
          </span>
          <span className="whitespace-nowrap font-medium text-[#5c5549]">№ 9:16</span>
        </div>
        <button onClick={onClose} aria-label={t.close} className="absolute right-1 top-1 cursor-pointer p-3 text-faint hover:text-fg">
          <X className="h-5 w-5" />
        </button>
        <div className="px-5 pb-7 pt-5 min-[380px]:px-6">
          <div className="mb-5">
            <p className="text-[19px] font-extrabold leading-snug tracking-[-0.02em]">{t.title}</p>
            <p className="mt-1 text-sm leading-relaxed text-dim">{reason}</p>
          </div>
          {providers && <AuthForm providers={providers} onSuccess={onSuccess} callbackURL="/app" />}
        </div>
        <div className="pg-pass-stub" aria-hidden="true">
          {p.stub}
          <small>{p.check}</small>
          <svg viewBox="0 0 16 18" className="pg-pass-punch" fill="none">
            <path d="M2.2 1.6 L14.6 9 L2.2 16.4 Z" fill="rgba(0,0,0,0.25)" />
            <path d="M2.4 2.6 L13.4 9" stroke="rgba(0,0,0,0.45)" strokeWidth={1.2} strokeLinecap="round" />
          </svg>
        </div>
      </div>
    </div>
  );
}
