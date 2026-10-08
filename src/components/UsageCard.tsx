"use client";

import Link from "next/link";
import { ArrowRight } from "lucide-react";
import type { Locale } from "@/i18n/config";
import { useLocale } from "@/i18n/client";
import profile from "@/i18n/dict/profile";
import type { UsageSummary } from "@/lib/usage";
import PlanBadge from "./PlanBadge";

/*
 * Тариф и расход: компактная карточка для шапки (наведение на аватарку и меню) и общие кусочки
 * для раздела «Тариф и лимиты» в профиле. Данные — сводка из lib/usage.ts (копия расхода от движка).
 */

/** «5 ноября»; год — только если он не текущий. */
function dayMonth(locale: Locale, date: Date, timeZone: string, thisYear: string) {
  const year = new Intl.DateTimeFormat("en-US", { year: "numeric", timeZone }).format(date);
  return new Intl.DateTimeFormat(locale === "ru" ? "ru-RU" : "en-US", {
    day: "numeric",
    month: "long",
    timeZone,
    ...(year !== thisYear ? { year: "numeric" } : {}),
  }).format(date);
}

/** Даты сводки для подписей: срок тарифа — по Москве (как на странице оплаты), сброс минут — 1-е число. */
export function usageDates(locale: Locale, u: UsageSummary) {
  const thisYear = u.month.key.slice(0, 4);
  return {
    until: u.until ? dayMonth(locale, new Date(u.until), "Europe/Moscow", thisYear) : null,
    resets: dayMonth(locale, new Date(`${u.month.resetsAt}T00:00:00Z`), "UTC", thisYear),
  };
}

/** Потраченные минуты — с округлением вверх, как «осталось N мин» у движка: лишнего не обещаем. */
export const minutesUsed = (u: UsageSummary) => Math.ceil(u.month.usedMinutes);

/** Можно ли продлить или купить тариф с сайта: Free и Pro/Studio со сроком (без срока и создателю — нечего). */
export const canBuy = (u: UsageSummary) => u.plan === "free" || ((u.plan === "pro" || u.plan === "studio") && u.until !== null);

/** Полоска расхода. Почти всё потрачено — красная. Сама полоска для чтения с экрана не нужна: рядом есть цифры. */
export function UsageBar({ used, cap, big = false }: { used: number; cap: number; big?: boolean }) {
  const share = cap > 0 ? Math.min(Math.max(used / cap, 0), 1) : 0;
  return (
    <div aria-hidden="true" className={`overflow-hidden rounded-full bg-raised ${big ? "h-3" : "h-1.5"}`}>
      <div
        className={`h-full rounded-full motion-safe:transition-[width] motion-safe:duration-500 ${share >= 0.9 ? "bg-rec" : "bg-fg"}`}
        style={{ width: `${share * 100}%` }}
      />
    </div>
  );
}

/** Видео за сутки — по делениям: сразу видно, сколько мест осталось. */
export function UsageSegments({ used, cap }: { used: number; cap: number }) {
  return (
    <div aria-hidden="true" className="flex h-3 gap-1">
      {Array.from({ length: cap }, (_, i) => (
        <span key={i} className={`flex-1 rounded-full ${i < used ? (used >= cap ? "bg-rec" : "bg-fg") : "bg-raised"}`} />
      ))}
    </div>
  );
}

const Row = ({ label, value }: { label: string; value: React.ReactNode }) => (
  <div className="flex items-baseline justify-between gap-3">
    <span className="text-dim">{label}</span>
    <span className="shrink-0 font-mono text-[12px] text-fg">{value}</span>
  </div>
);

/**
 * Компактная карточка для шапки. usage: undefined — ещё грузим (заглушки той же высоты, что и данные),
 * null — не загрузилось. plan — из сессии: метка видна сразу, пока сводка в пути.
 */
export default function UsageCard({ usage, plan }: { usage: UsageSummary | null | undefined; plan: string }) {
  const locale = useLocale();
  const t = profile[locale].usage;

  if (usage === undefined) {
    // Заглушки повторяют высоты карточки (строка 13px ≈ h-5, мелкая подпись — h-4, кнопка — h-9), чтобы она не прыгала
    const paid = plan === "pro" || plan === "studio";
    return (
      <div className="space-y-3 px-3 py-2.5 text-[13px]" aria-busy="true">
        <div className="flex min-h-5 items-center justify-between gap-2">
          <PlanBadge plan={plan} />
        </div>
        <span className="sr-only">{t.loading}</span>
        {paid && (
          <div className="space-y-1.5" aria-hidden="true">
            <div className="h-5 w-32 rounded bg-raised motion-safe:animate-pulse" />
            <div className="h-1.5 rounded-full bg-raised" />
            <div className="h-4 w-44 rounded bg-raised motion-safe:animate-pulse" />
          </div>
        )}
        <div className="space-y-2" aria-hidden="true">
          {Array.from({ length: plan === "creator" ? 3 : 2 }, (_, i) => (
            <div key={i} className="h-5 rounded bg-raised motion-safe:animate-pulse" />
          ))}
        </div>
        {/* Кнопка «Продлить» / «Больше видео» — у всех, кроме создателя */}
        {plan !== "creator" && <div className="h-9 rounded-lg bg-raised motion-safe:animate-pulse" aria-hidden="true" />}
      </div>
    );
  }

  if (usage === null) {
    return (
      <div className="space-y-2 px-3 py-2.5 text-[13px]">
        <PlanBadge plan={plan} />
        <p className="text-dim">{t.failed}</p>
      </div>
    );
  }

  const u = usage;
  const d = usageDates(locale, u);
  const term = u.plan === "free" ? null : d.until ? t.until(d.until) : t.noTerm;
  // Пока движок ничего не присылал, «0 из …» не пишем: расход мог быть до того, как сайт начал его хранить
  const showUnknown = !u.known && (u.month.capMinutes !== null || u.day.cap !== null);
  const cta =
    u.plan === "free" ? { href: "/#pricing", text: t.upgrade } : canBuy(u) ? { href: "/profile#plan", text: t.extend } : null;

  return (
    <div className="space-y-3 px-3 py-2.5 text-[13px]">
      <div className="flex min-h-5 items-center justify-between gap-2">
        <PlanBadge plan={u.plan} anon={u.plan === "guest"} />
        {term && <span className="truncate text-xs text-dim">{term}</span>}
      </div>

      {u.month.capMinutes !== null && (
        <div className="space-y-1.5">
          <p className="text-dim">{t.monthShort}</p>
          <UsageBar used={u.known ? u.month.usedMinutes : 0} cap={u.month.capMinutes} />
          <p className="text-xs text-dim">
            <span className="font-mono text-fg">
              {u.known ? t.monthUsed(minutesUsed(u), u.month.capMinutes) : t.monthCap(u.month.capMinutes)}
            </span>
            {" · "}
            {t.resets(d.resets)}
          </p>
        </div>
      )}

      <div className="space-y-2">
        {u.plan === "creator" && <Row label={t.monthShort} value={t.noLimit} />}
        <Row
          label={t.day}
          value={u.day.cap === null ? t.noLimit : u.known ? t.dayUsed(u.day.used, u.day.cap) : t.dayCap(u.day.cap)}
        />
        {u.day.freesInHours !== null && <p className="-mt-1 text-right text-xs text-rec">{t.dayFrees(u.day.freesInHours)}</p>}
        <Row label={t.video} value={u.videoMaxMinutes === null ? t.noLimit : t.videoMax(u.videoMaxMinutes)} />
      </div>

      {showUnknown && <p className="text-xs text-faint">{t.unknown}</p>}

      {cta && (
        <Link
          href={cta.href}
          className="group flex h-9 items-center justify-center gap-1.5 rounded-lg bg-signal text-[13px] font-semibold text-on-signal"
        >
          {cta.text}
          <ArrowRight className="h-3.5 w-3.5 motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5" aria-hidden="true" />
        </Link>
      )}
    </div>
  );
}
