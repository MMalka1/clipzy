"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { useLocale } from "@/i18n/client";
import auth from "@/i18n/dict/auth";
import AuthForm, { type Providers } from "./AuthForm";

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
      className="ed-scrim fixed inset-0 z-50 flex justify-center overflow-y-auto overscroll-contain bg-black/75 p-4 backdrop-blur-sm min-[380px]:p-5"
    >
      {/* my-auto, а не items-center: форма выше экрана телефона — тогда она начинается сверху и прокручивается,
          а не обрезается сверху вместе с заголовком и крестиком.
          Окно — тёмный лист редактора (app-night.css, .ed-sheet): открывается только внутри /app */}
      <div className="ed-sheet my-auto w-full max-w-sm px-5 pb-7 pt-6 min-[380px]:px-6">
        <div className="mb-6 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="ed-sheet-title">{t.title}</p>
            <p className="mt-2 text-sm leading-relaxed text-dim">{reason}</p>
          </div>
          <button onClick={onClose} aria-label={t.close} className="ed-x">
            <X className="h-5 w-5" />
          </button>
        </div>
        {providers && <AuthForm providers={providers} onSuccess={onSuccess} callbackURL="/app" />}
      </div>
    </div>
  );
}
