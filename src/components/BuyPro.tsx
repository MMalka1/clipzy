"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import { useLocale } from "@/i18n/client";
import growth from "@/i18n/dict/growth";

type Offer = "pro" | "studio";
const OFFERS: Offer[] = ["pro", "studio"]; // как OFFERS в lib/payments.ts

/**
 * Выбор и покупка тарифа: Pro или Studio на 30 дней; описание и цена на кнопке меняются.
 * Не вошли — ведём на вход и возвращаем сюда с ?buy=<тариф>, тогда оплата открывается сама.
 * Ссылку на оплату даёт сервер (/api/pay) — ключи Platega в браузер не попадают.
 */
export default function BuyPro({ className = "", initial = "pro" }: { className?: string; initial?: Offer }) {
  const t = growth[useLocale()].pay;
  const router = useRouter();
  const [plan, setPlan] = useState<Offer>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const auto = useRef(false);

  async function buy(which: Offer) {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/pay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ offer: which }),
      });
      const data = (await res.json().catch(() => null)) as { url?: string; error?: string } | null;
      if (res.status === 401) {
        router.push(`/login?next=${encodeURIComponent(`/?buy=${which}#pricing`)}`);
        return;
      }
      if (!res.ok || !data?.url) throw new Error(data?.error || t.failed);
      window.location.href = data.url;
    } catch (e) {
      setError(e instanceof Error ? e.message : t.failed);
      setBusy(false);
    }
  }

  // Вернулись после входа с ?buy=… — выбираем тот же тариф и открываем оплату (один раз)
  useEffect(() => {
    const want = new URLSearchParams(window.location.search).get("buy") as Offer | null;
    if (auto.current || !want || !OFFERS.includes(want)) return;
    auto.current = true;
    window.history.replaceState(null, "", window.location.pathname + window.location.hash);
    setPlan(want);
    buy(want);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Карточка тарифа на главной (PlanPick) выбирает тариф здесь — покупка всё равно только по кнопке ниже
  useEffect(() => {
    const pick = (e: Event) => {
      const want = (e as CustomEvent<unknown>).detail;
      if (OFFERS.includes(want as Offer)) setPlan(want as Offer);
    };
    window.addEventListener("clipzy:plan", pick);
    return () => window.removeEventListener("clipzy:plan", pick);
  }, []);

  const seg = (on: boolean) =>
    `h-11 flex-1 cursor-pointer rounded-lg text-[15px] font-semibold transition-colors sm:h-10 ${on ? "bg-fg text-ink" : "text-dim hover:text-fg"}`;

  return (
    <div className={`mx-auto flex w-full max-w-sm flex-col items-stretch gap-3 ${className}`}>
      <div role="radiogroup" aria-label={t.plans.pro + " / " + t.plans.studio} className="flex rounded-xl border-2 border-fg p-1">
        {OFFERS.map((p) => (
          <button
            key={p}
            type="button"
            role="radio"
            aria-checked={plan === p}
            onClick={() => setPlan(p)}
            className={`relative ${seg(plan === p)}`}
          >
            {t.plans[p]}
            {/* Pro — выбор по умолчанию: пометка помогает решиться, ничего не утверждая о других покупателях */}
            {p === "pro" && (
              <span className="absolute -top-2.5 right-2 rounded bg-rec px-1.5 py-px font-mono text-[10px] font-semibold uppercase leading-4 tracking-wider text-white">
                {t.best}
              </span>
            )}
          </button>
        ))}
      </div>
      {/* Что даёт тариф — списком: его пробегают глазами */}
      <ul className="mx-auto space-y-1.5 text-[15px] leading-snug">
        {t.points[plan].map((x) => (
          <li key={x} className="flex items-start gap-2">
            <Check className="mt-0.5 h-4 w-4 shrink-0 text-rec" strokeWidth={3} aria-hidden="true" />
            {x}
          </li>
        ))}
      </ul>
      <button
        type="button"
        onClick={() => buy(plan)}
        disabled={busy}
        // Studio — шартрез, как его маркер в чеке; Pro — фирменный жёлтый
        // min-h, а не h: в узкой карточке (профиль на телефоне) цена может уйти на вторую строку
        className={`flex min-h-14 cursor-pointer flex-col items-center justify-center rounded-xl ${plan === "studio" ? "bg-lime" : "bg-signal"} px-5 py-2 text-[#17140f] shadow-[0_3px_0_#17140f] transition-transform hover:-translate-y-0.5 disabled:cursor-wait disabled:opacity-70 sm:px-6`}
      >
        {busy ? (
          <span className="text-[17px] font-bold">{t.going}</span>
        ) : (
          <>
            <span className="text-[17px] font-bold leading-tight">{t.buy(t.plans[plan])}</span>
            <span className="text-balance text-[13px] font-semibold leading-tight">
              {/* неразрывный пробел перед точкой: если цена не влезет в строку, «·» останется в конце первой */}
              {t.price[plan]}{"\u00a0"}· {t.perDay[plan]}
            </span>
          </>
        )}
      </button>
      {/* Главное сомнение — «будут списывать каждый месяц»: снимаем его прямо у кнопки, подробности — мельче */}
      <p className="text-center text-[15px] font-semibold">{t.once}</p>
      <p className="text-center text-xs leading-relaxed text-dim">{t.note}</p>
      {error && (
        <p role="alert" className="text-center text-sm text-rec">
          {error}
        </p>
      )}
    </div>
  );
}
