"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Check, Crown, LoaderCircle, Lock, LogOut, Film } from "lucide-react";
import { NAME_TAKEN, useNameCheck } from "@/components/AuthForm";
import Avatar, { AWARD_STICKERS, UserAvatar, avatarsFor, initialOf, parseUserImage, presetImage } from "@/components/Avatar";
import { Note } from "@/components/Hand";
import LangSwitch from "@/components/LangSwitch";
import { LogoIcon } from "@/components/Logo";
import { usageDates } from "@/components/UsageCard";
import { useLocale } from "@/i18n/client";
import profile from "@/i18n/dict/profile";
import { authClient } from "@/lib/auth-client";
import { effectivePlan } from "@/lib/plan";
import type { UsageSummary } from "@/lib/usage";
import InviteCard from "./InviteCard";
import MonthRecap from "./MonthRecap";
import PlanLimits from "./PlanLimits";

type SessionUser = {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  image?: string | null;
  isAnonymous?: boolean | null;
  plan?: string;
  planUntil?: string | Date | null;
  createdAt?: string | Date;
};

const planTitle = (plan: string) => plan[0].toUpperCase() + plan.slice(1);

/** Номер пропуска — из id пользователя: всегда один и тот же, пять цифр */
function passNumber(id: string) {
  let h = 7;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) % 100000;
  return String(h).padStart(5, "0");
}

// Поле с кнопкой: в строку, а когда вместе не помещаются (телефон) — кнопка уходит под поле во всю ширину.
// 16px в поле на телефоне — иначе iOS увеличивает страницу при фокусе
const FIELD_ROW = "mt-1.5 flex flex-wrap gap-2";
const FIELD = "h-11 min-w-0 grow-[999] basis-44 rounded-lg border bg-ink px-3.5 text-base outline-none sm:text-[15px]";
const FIELD_BUTTON =
  "h-11 shrink-0 grow cursor-pointer rounded-lg bg-fg px-4 text-sm font-semibold text-ink disabled:cursor-default disabled:opacity-40";

/** Профиль: пропуск монтажёра (наклейка, имя, почта, тариф печатью), тариф и лимиты, данные, лист наклеек, выход.
 *  usage — сводка тарифа и расхода, посчитанная на сервере (page.tsx); null — гость или не загрузилась. */
export default function ProfileView({ usage }: { usage: UsageSummary | null }) {
  const t = profile[useLocale()];
  const router = useRouter();
  const { data, isPending, refetch } = authClient.useSession();
  const user = data?.user as SessionUser | undefined;

  if (isPending) {
    return (
      <p className="flex items-center gap-2 text-dim">
        <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" /> {t.loading}
      </p>
    );
  }

  if (!user || user.isAnonymous) {
    return (
      <section className="relative mx-auto mt-14 max-w-md rotate-[0.5deg] rounded-sm bg-panel px-7 pb-9 pt-10 text-center shadow-[0_1px_2px_rgba(60,40,10,0.14),0_20px_50px_-30px_rgba(60,40,10,0.5)]">
        {/* Карточка приклеена к столу скотчем; аватарки — наклейки, ждут, кто их возьмёт */}
        <span className="tape -top-3.5 left-1/2 -ml-12 -rotate-3" aria-hidden="true" />
        <div className="flex justify-center gap-2">
          {["cat", "podcaster", "fox"].map((id, i) => (
            <Avatar key={id} id={id} size={56} className={i === 1 ? "-translate-y-2 rotate-3" : i === 0 ? "-rotate-6" : "rotate-6"} />
          ))}
        </div>
        <Note className="mt-2 block -rotate-2 text-[22px]">{t.guestNote}</Note>
        <h1 className="mt-4 text-balance text-[22px] font-extrabold leading-tight tracking-[-0.02em]">{t.guestTitle}</h1>
        <p className="mt-2 text-dim">{t.guestText}</p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Link href="/login?mode=signup" className="inline-flex h-11 items-center rounded-full bg-fg px-5 text-sm font-semibold text-ink">
            {t.signUp}
          </Link>
          <Link href="/login?mode=signin" className="inline-flex h-11 items-center rounded-full border border-line-strong px-5 text-sm">
            {t.logIn}
          </Link>
        </div>
      </section>
    );
  }

  return <SignedIn user={user} usage={usage} onChanged={() => refetch()} onLogOut={async () => {
    await authClient.signOut();
    router.push("/");
    router.refresh();
  }} />;
}

function SignedIn({
  user,
  usage,
  onChanged,
  onLogOut,
}: {
  user: SessionUser;
  usage: UsageSummary | null;
  onChanged: () => void;
  onLogOut: () => void;
}) {
  const locale = useLocale();
  const t = profile[locale];
  const router = useRouter();
  const parsed = parseUserImage(user.image);
  // Фото из Google/Telegram запоминаем, чтобы к нему можно было вернуться
  const [photo] = useState(parsed && "url" in parsed ? parsed.url : null);
  const [picked, setPicked] = useState<string | null>(user.image ?? null);
  const [status, setStatus] = useState<"" | "saving" | "saved" | "error">("");
  const [name, setName] = useState(user.name ?? "");
  const [nameStatus, setNameStatus] = useState<"" | "saving" | "saved" | "error" | "taken">("");
  const { takenName, check: checkName } = useNameCheck();
  // Имя занято другим: ответ сервера при сохранении или подсказка, пока печатают (своё имя — не в счёт)
  const nameTaken =
    nameStatus === "taken" || (nameStatus === "" && takenName !== null && takenName === name && name.trim() !== user.name);
  // Наклейки за достижения: какие открыты (/api/achievements) и сколько клипов уже собрано
  const [earned, setEarned] = useState<{ awards: string[]; clips: number; ten: number } | null>(null);
  useEffect(() => {
    let alive = true;
    fetch("/api/achievements", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (alive && d) setEarned(d);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  const [promo, setPromo] = useState("");
  const [promoStatus, setPromoStatus] = useState<"" | "saving" | "done" | "error">("");
  const [promoText, setPromoText] = useState("");

  // Пробный Pro после срока показываем как Free (сервер поправит базу при следующем заходе в редактор)
  const plan = effectivePlan(user);
  const dateFmt = new Intl.DateTimeFormat(locale === "ru" ? "ru-RU" : "en-US", { day: "numeric", month: "long" });
  const longFmt = new Intl.DateTimeFormat(locale === "ru" ? "ru-RU" : "en-US", { day: "numeric", month: "long", year: "numeric" });

  async function applyPromo(e: React.FormEvent) {
    e.preventDefault();
    const code = promo.trim();
    if (!code) return;
    setPromoStatus("saving");
    setPromoText("");
    try {
      const res = await fetch("/api/promo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || t.promoFailed);
      setPromoStatus("done");
      setPromoText(t.promoDone(planTitle(data.plan), dateFmt.format(new Date(data.until))));
      setPromo("");
      onChanged();
      router.refresh(); // раздел «Тариф и лимиты» считается на сервере — пересчитываем под новый план
      // Движок верит плану из токена — берём новый, чтобы в редакторе Pro заработал без перезагрузки
      import("@/lib/engine").then((m) => m.engineSession(true)).catch(() => {});
    } catch (err) {
      setPromoStatus("error");
      setPromoText(err instanceof Error ? err.message : t.promoFailed);
    }
  }

  async function saveImage(image: string | null) {
    setPicked(image);
    setStatus("saving");
    const { error } = await authClient.updateUser({ image });
    setStatus(error ? "error" : "saved");
    if (!error) onChanged();
  }

  async function saveName(e: React.FormEvent) {
    e.preventDefault();
    const clean = name.trim().replace(/\s+/g, " ").slice(0, 60);
    if (!clean || clean === user.name) return;
    setNameStatus("saving");
    const { error } = await authClient.updateUser({ name: clean });
    setNameStatus(error ? (error.code === NAME_TAKEN ? "taken" : "error") : "saved");
    if (!error) onChanged();
  }

  const pickedPreset = picked?.startsWith("preset:") ? picked.slice(7) : null;
  const showEmail = !user.email.endsWith(".invalid");
  // Срок тарифа на печати — только у Pro/Studio (у создателя срока нет, даже если в базе остался старый):
  // из сводки сервера по Москве, как на странице оплаты; сводка не загрузилась — из сессии, тоже по Москве
  const until =
    plan === "pro" || plan === "studio"
      ? usage
        ? usageDates(locale, usage).until
        : user.planUntil
          ? new Intl.DateTimeFormat(locale === "ru" ? "ru-RU" : "en-US", {
              day: "numeric",
              month: "long",
              year: "numeric",
              timeZone: "Europe/Moscow",
            }).format(new Date(user.planUntil))
          : null
      : null;
  const since = user.createdAt ? longFmt.format(new Date(user.createdAt)) : null;

  return (
    <div className="space-y-12">
      {/* Пропуск монтажёра: та же карточка, что на входе (прорезь под шнурок, корешок с пробитым треугольником) */}
      <section aria-label={t.pass.title} className="pg-pass pf-pass">
        <span className="pg-pass-paper" aria-hidden="true" />
        <span className="pg-pass-slot" aria-hidden="true" />
        <div className="pg-pass-head" aria-hidden="true">
          <span className="flex min-w-0 items-center gap-2.5">
            <LogoIcon className="h-6 w-6 shrink-0" />
            {/* на телефоне — без «· Clipzy»: иначе заголовок обрезается */}
            <span className="truncate">
              {t.pass.title.split(" · ")[0]}
              <span className="hidden sm:inline"> · {t.pass.title.split(" · ")[1]}</span>
            </span>
          </span>
          <span className="whitespace-nowrap font-medium text-[#5c5549]">{t.pass.no(passNumber(user.id))}</span>
        </div>

        <div className="pf-pass-body">
          {/* Фото — наклейка в кармашках-уголках */}
          <div className="pf-photo">
            {(["tl", "tr", "br", "bl"] as const).map((c) => (
              <span key={c} className="pcorner" data-c={c} aria-hidden="true" />
            ))}
            <UserAvatar key={picked ?? ""} image={picked} name={user.name} email={user.email} size={140} title={user.name} className="pf-photo-pic" />
            {user.plan === "creator" && (
              <Crown
                className="absolute -right-4 -top-5 z-[3] h-10 w-10 rotate-[18deg] fill-[#F9DC0C] text-[#0B0B0B]"
                strokeWidth={1.4}
                aria-label="creator"
              />
            )}
            <Note className="pf-note">{t.note}</Note>
          </div>

          {/* Поля и печать: печать справа от полей, а когда рядом не помещается — под ними */}
          <div className="pf-info">
            <dl className="pf-fields">
              <div>
                <dt>{t.pass.name}</dt>
                <dd>
                  <h1 className="pf-name">{user.name}</h1>
                </dd>
              </div>
              {showEmail && (
                <div>
                  <dt>{t.pass.email}</dt>
                  <dd className="pf-mono flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="min-w-0 [overflow-wrap:anywhere]">{user.email}</span>
                    <span className={`pf-chip ${user.emailVerified ? "" : "is-warn"}`}>{user.emailVerified ? t.verified : t.notVerified}</span>
                  </dd>
                </div>
              )}
              {since && (
                <div>
                  <dt>{t.pass.since}</dt>
                  <dd className="pf-mono">{since}</dd>
                </div>
              )}
              <div className="sr-only">
                <dt>{t.pass.plan}</dt>
                <dd>
                  {t.pass.stamp[plan] ?? planTitle(plan)}, {t.pass.stampNote(until)}
                </dd>
              </div>
            </dl>

            {/* Тариф — резиновой печатью: прихлопывается при открытии */}
            <span className={`pg-stamp pf-stamp pf-stamp-${plan}`} aria-hidden="true">
              <b>{t.pass.stamp[plan] ?? planTitle(plan)}</b>
              <small>{t.pass.stampNote(until)}</small>
            </span>
          </div>
        </div>

        <div className="pg-pass-stub" aria-hidden="true">
          {t.pass.stub}
          <small>{t.pass.check}</small>
          <span className="barcode pf-barcode" />
          <svg viewBox="0 0 16 18" className="pg-pass-punch" fill="none">
            {/* у дырки есть глубина: тень от верхней кромки картона на столе под ней */}
            <path d="M2.2 1.6 L14.6 9 L2.2 16.4 Z" fill="rgba(60,40,10,0.16)" />
            <path d="M2.4 2.6 L13.4 9" stroke="rgba(60,40,10,0.35)" strokeWidth={1.2} strokeLinecap="round" />
          </svg>
        </div>
      </section>

      {/* Под пропуском: в монтажную и выход */}
      <div className="-mt-6 flex flex-wrap justify-center gap-2 sm:justify-end">
        <Link
          href="/app"
          className="flex h-11 items-center justify-center gap-2 rounded-full bg-fg px-5 text-sm font-semibold text-ink transition-transform hover:-rotate-1"
        >
          <Film className="h-4 w-4" aria-hidden="true" /> {t.projects}
        </Link>
        <button
          onClick={onLogOut}
          className="flex h-11 cursor-pointer items-center justify-center gap-2 rounded-full border border-line-strong px-5 text-sm transition-colors hover:bg-raised"
        >
          <LogOut className="h-4 w-4" aria-hidden="true" /> {t.logOut}
        </button>
      </div>

      <div className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-12">
        <div className="min-w-0 space-y-10">
          {/* Тариф, лимиты и расход; продление и промокод — здесь же */}
          <PlanLimits usage={usage}>
            {/* Промокод на пробный Pro — пока план Free */}
            {(plan === "free" || promoStatus === "done") && (
              <form onSubmit={applyPromo} className="mt-6 border-t border-line pt-5">
                <label htmlFor="profile-promo" className="text-sm text-dim">
                  {t.promo}
                </label>
                <div className={FIELD_ROW}>
                  <input
                    id="profile-promo"
                    value={promo}
                    maxLength={32}
                    autoComplete="off"
                    autoCapitalize="characters"
                    spellCheck={false}
                    onChange={(e) => {
                      setPromo(e.target.value.toUpperCase());
                      setPromoStatus("");
                    }}
                    placeholder={t.promoPlaceholder}
                    className={`${FIELD} border-line-strong font-mono uppercase placeholder:normal-case focus:border-dim`}
                  />
                  <button disabled={!promo.trim() || promoStatus === "saving"} className={FIELD_BUTTON}>
                    {promoStatus === "saving" ? <LoaderCircle className="h-4 w-4 animate-spin" /> : t.promoApply}
                  </button>
                </div>
                <p className="mt-1.5 min-h-5 text-sm" role="status">
                  {promoStatus === "done" && <span className="text-dim">{promoText}</span>}
                  {promoStatus === "error" && <span className="text-rec">{promoText}</span>}
                </p>
              </form>
            )}
          </PlanLimits>

          {/* Приведи друга: личная ссылка, за друга — день Pro обоим */}
          <InviteCard />

          {/* Итоги месяца: карточка для сторис */}
          <MonthRecap />

          {/* Данные аккаунта */}
          <section aria-labelledby="account-title" className="rounded-sm bg-panel px-6 py-7 shadow-[0_20px_50px_-34px_rgba(60,40,10,0.5)]">
            <h2 id="account-title" className="text-xl font-bold">
              {t.account}
            </h2>
            <form onSubmit={saveName} className="mt-5">
              <label htmlFor="profile-name" className="text-sm text-dim">
                {t.name}
              </label>
              <div className={FIELD_ROW}>
                <input
                  id="profile-name"
                  value={name}
                  maxLength={60}
                  onChange={(e) => {
                    setName(e.target.value);
                    setNameStatus("");
                    if (e.target.value.trim() !== user.name) checkName(e.target.value);
                  }}
                  placeholder={t.namePlaceholder}
                  aria-invalid={nameTaken || undefined}
                  aria-describedby="profile-name-status"
                  className={`${FIELD} ${nameTaken ? "border-rec focus:border-rec" : "border-line-strong focus:border-dim"}`}
                />
                <button disabled={!name.trim() || name.trim() === user.name || nameStatus === "saving"} className={FIELD_BUTTON}>
                  {nameStatus === "saving" ? <LoaderCircle className="h-4 w-4 animate-spin" /> : t.save}
                </button>
              </div>
              <p id="profile-name-status" className="mt-1.5 min-h-5 text-sm" role="status">
                {nameStatus === "saved" && <span className="text-dim">{t.saved}</span>}
                {nameStatus === "error" && <span className="text-rec">{t.saveFailed}</span>}
                {nameTaken && <span className="text-rec">{t.nameTaken}</span>}
              </p>
            </form>

            <dl className="mt-3 space-y-4 border-t border-line pt-5 text-[15px]">
              {showEmail && (
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <dt className="text-dim">{t.email}</dt>
                  {/* длинный адрес на узком экране переносится, пометка «подтверждена» уходит под него */}
                  <dd className="flex min-w-0 max-w-full flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="min-w-0 [overflow-wrap:anywhere]">{user.email}</span>
                    <span className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${user.emailVerified ? "bg-raised text-dim" : "bg-rec/10 text-rec"}`}>
                      {user.emailVerified ? t.verified : t.notVerified}
                    </span>
                  </dd>
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                <dt className="text-dim">{t.language}</dt>
                <dd>
                  <LangSwitch />
                </dd>
              </div>
            </dl>
          </section>
        </div>

        {/* Лист наклеек: выбранная — отклеена и уже на пропуске */}
        <section aria-labelledby="stickers-title" className="pf-sheet lg:sticky lg:top-8 lg:self-start">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <h2 id="stickers-title" className="text-xl font-bold">
              {t.stickers}
            </h2>
            <p className="flex min-h-5 items-center gap-1.5 text-sm" role="status">
              {status === "saving" && <LoaderCircle className="h-4 w-4 animate-spin text-dim" aria-hidden="true" />}
              {status === "saved" && (
                <>
                  <Check className="h-4 w-4 text-fg" aria-hidden="true" /> {t.saved}
                </>
              )}
              {status === "error" && <span className="text-rec">{t.saveFailed}</span>}
            </p>
          </div>
          <p className="mt-1 text-sm text-dim">{t.stickersHint}</p>
          <div role="radiogroup" aria-label={t.avatar} className="pf-sheet-grid">
            {avatarsFor(user.plan).map((id) => {
              const on = pickedPreset === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  aria-label={t.avatarNames[id] ?? id}
                  title={t.avatarNames[id] ?? id}
                  onClick={() => saveImage(presetImage(id))}
                  className={`pf-sticker ${on ? "is-on" : ""}`}
                >
                  <Avatar id={id} size={72} className="h-full w-full" />
                </button>
              );
            })}
            {/* Без наклейки: фото из аккаунта Google/Telegram или буква */}
            {photo && (
              <button
                type="button"
                role="radio"
                aria-checked={picked === photo}
                onClick={() => saveImage(photo)}
                className={`pf-sticker ${picked === photo ? "is-on" : ""}`}
                title={t.photo}
                aria-label={t.photo}
              >
                <UserAvatar image={photo} size={72} className="h-full w-full" />
              </button>
            )}
            <button
              type="button"
              role="radio"
              aria-checked={!picked || (!pickedPreset && picked !== photo)}
              onClick={() => saveImage(null)}
              className={`pf-sticker ${!picked ? "is-on" : ""}`}
              title={t.letter}
              aria-label={t.letter}
            >
              <Avatar size={72} initial={initialOf(user.name, user.email)} className="h-full w-full" />
            </button>
          </div>

          {/* За дела: открытые — как обычные наклейки, закрытые — серые с замком и подсказкой, как открыть */}
          <h3 className="mt-8 text-base font-bold">{t.awards.title}</h3>
          <p className="mt-0.5 text-sm text-dim">{t.awards.hint}</p>
          <div role="radiogroup" aria-label={t.awards.title} className="pf-sheet-grid">
            {AWARD_STICKERS.map(({ id, award }) => {
              const name = t.avatarNames[id] ?? id;
              if (earned?.awards.includes(award)) {
                const on = pickedPreset === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    aria-label={name}
                    title={name}
                    onClick={() => saveImage(presetImage(id))}
                    className={`pf-sticker ${on ? "is-on" : ""}`}
                  >
                    <Avatar id={id} size={72} className="h-full w-full" />
                  </button>
                );
              }
              const how = t.awards.how(award, earned?.clips ?? 0, earned?.ten ?? 10);
              return (
                <span key={id} role="img" aria-label={`${name} — ${t.awards.locked}: ${how}`} title={how} className="pf-sticker is-locked">
                  <Avatar id={id} size={72} className="h-full w-full" />
                  <Lock className="pf-lock" aria-hidden="true" />
                </span>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}
