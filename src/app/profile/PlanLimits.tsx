"use client";

import { useEffect, useRef } from "react";
import BuyPro from "@/components/BuyPro";
import PlanBadge from "@/components/PlanBadge";
import { UsageBar, UsageSegments, canBuy, minutesUsed, usageDates } from "@/components/UsageCard";
import { useLocale } from "@/i18n/client";
import profile from "@/i18n/dict/profile";
import type { UsageSummary } from "@/lib/usage";

/** Плитка лимита: крупная цифра, «из N», полоска и подпись. */
function Tile({
  title,
  big,
  of,
  note,
  hot = false,
  children,
}: {
  title: string;
  big: string;
  of?: string;
  note?: string | null;
  hot?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col rounded-lg border border-line bg-ink/60 px-4 py-4">
      <p className="text-sm text-dim">{title}</p>
      <p className="mt-2 flex min-h-[26px] flex-wrap items-baseline gap-x-1.5">
        {/* Цифры — крупно акцентным шрифтом; слова («без лимита») в нём не помещаются в плитку */}
        <span
          className={
            /^\d/.test(big)
              ? "font-logo text-[26px] leading-none tracking-[-0.02em]"
              : "text-xl font-extrabold leading-tight tracking-[-0.02em]"
          }
        >
          {big}
        </span>
        {of && <span className="text-sm text-dim">{of}</span>}
      </p>
      {children && <div className="mt-3">{children}</div>}
      {note && <p className={`mt-2.5 text-[13px] leading-snug ${hot ? "text-rec" : "text-dim"}`}>{note}</p>}
    </div>
  );
}

/**
 * Раздел «Тариф и лимиты» в профиле: сводка приходит с сервера (page.tsx), браузер ничего не догружает.
 * children — то, что относится к тарифу, но живёт в ProfileView (форма промокода).
 */
export default function PlanLimits({ usage, children }: { usage: UsageSummary | null; children?: React.ReactNode }) {
  const locale = useLocale();
  const t = profile[locale].usage;
  const ref = useRef<HTMLElement>(null);

  // Пришли по ссылке «Продлить тариф» (/profile#plan): профиль рисуется после загрузки сессии,
  // и к якорю браузер прокрутить не успел — докручиваем сами
  useEffect(() => {
    if (window.location.hash !== "#plan") return;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    ref.current?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  }, []);

  const shell = "scroll-mt-6 rounded-sm bg-panel px-6 py-7 shadow-[0_20px_50px_-34px_rgba(60,40,10,0.5)]";

  if (!usage) {
    return (
      <section id="plan" ref={ref} aria-labelledby="plan-title" className={shell}>
        <h2 id="plan-title" className="text-xl font-bold">
          {t.title}
        </h2>
        <p className="mt-2 text-dim">{t.failed}</p>
        {children}
      </section>
    );
  }

  const u = usage;
  const d = usageDates(locale, u);
  const term =
    u.plan === "free" ? t.freeTerm : d.until ? `${t.until(d.until)} · ${t.daysLeft(u.daysLeft ?? 0)}` : t.noTerm;
  const cap = u.month.capMinutes;
  const dayCap = u.day.cap;

  return (
    <section id="plan" ref={ref} aria-labelledby="plan-title" className={shell}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h2 id="plan-title" className="text-xl font-bold">
          {t.title}
        </h2>
        <PlanBadge plan={u.plan} />
      </div>
      <p className="mt-1.5 text-[15px] text-dim">{term}</p>

      <div className="mt-6 grid gap-3 sm:grid-cols-2">
        {/* Минуты месяца: считаются только в Pro и Studio */}
        {cap !== null ? (
          <Tile
            title={t.month}
            big={String(u.known ? minutesUsed(u) : cap)}
            of={u.known ? t.ofMinutes(cap) : t.minPerMonth}
            note={t.resetsLong(d.resets)}
          >
            <UsageBar used={u.known ? u.month.usedMinutes : 0} cap={cap} big />
          </Tile>
        ) : u.plan === "creator" ? (
          <Tile title={t.month} big={t.noLimit} />
        ) : (
          <Tile title={t.month} big={t.notCounted} note={t.notCountedNote} />
        )}

        {/* Видео за сутки: Free и Pro — по счёту, Studio и создатель — без лимита */}
        {dayCap !== null ? (
          <Tile
            title={t.day}
            big={String(u.known ? u.day.used : dayCap)}
            of={u.known ? t.of(dayCap) : t.perDay}
            note={u.day.freesInHours !== null ? t.dayFreesLong(u.day.freesInHours) : t.dayRolling}
            hot={u.day.freesInHours !== null}
          >
            {dayCap <= 12 ? (
              <UsageSegments used={u.known ? u.day.used : 0} cap={dayCap} />
            ) : (
              <UsageBar used={u.known ? u.day.used : 0} cap={dayCap} big />
            )}
          </Tile>
        ) : (
          <Tile title={t.day} big={t.noLimit} note={u.known ? t.dayRecent(u.day.used) : null} />
        )}
      </div>

      <dl className="mt-5 flex flex-wrap items-baseline justify-between gap-2 border-t border-line pt-5 text-[15px]">
        <dt className="text-dim">{t.video}</dt>
        <dd className="font-mono text-sm">{u.videoMaxMinutes === null ? t.noLimit : t.videoMax(u.videoMaxMinutes)}</dd>
      </dl>
      <p className="mt-3 text-[13px] text-faint">{u.known ? t.synced : t.unknown}</p>

      {canBuy(u) && (
        <div className="mt-6 border-t border-line pt-6">
          {/* Pro поверх действующего Studio сайт не продаёт (/api/pay) — Studio только продлевает */}
          <h3 className="text-center text-lg font-bold">
            {u.plan === "free" ? t.buyFree : u.plan === "pro" ? t.buyPaid : t.extend}
          </h3>
          {u.plan !== "free" && <p className="mt-1 text-center text-sm text-dim">{t.buyPaidNote(u.plan === "pro")}</p>}
          <BuyPro className="mt-4" initial={u.plan === "studio" ? "studio" : "pro"} />
        </div>
      )}

      {children}
    </section>
  );
}
