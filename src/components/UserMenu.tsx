"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { ChartColumn, CircleUser, Crown, Film, LogOut } from "lucide-react";
import { authClient } from "@/lib/auth-client";
import { effectivePlan } from "@/lib/plan";
import type { UsageSummary } from "@/lib/usage";
import { useLocale } from "@/i18n/client";
import auth from "@/i18n/dict/auth";
import growth from "@/i18n/dict/growth";
import { UserAvatar } from "./Avatar";
import UsageCard from "./UsageCard";

/*
 * Тариф и расход для карточки у аватарки: грузим при первом наведении, фокусе или открытии меню
 * и держим в памяти страницы (по человеку — на случай смены аккаунта). Освежаем не чаще раза в минуту:
 * после загрузки видео в редакторе цифры должны догнать без перезагрузки.
 */
const FRESH = 60_000;
const usageCache = new Map<string, { at: number; value?: UsageSummary; req?: Promise<UsageSummary | null> }>();

function fetchUsage(uid: string): Promise<UsageSummary | null> {
  const c = usageCache.get(uid);
  if (c?.req) return c.req;
  if (c?.value && Date.now() - c.at < FRESH) return Promise.resolve(c.value);
  const req = fetch("/api/usage", { cache: "no-store" })
    .then((r) => (r.ok ? (r.json() as Promise<UsageSummary>) : null))
    .catch(() => null)
    .then((value) => {
      // Не загрузилось — оставляем прежние цифры (если были), а в следующий раз попробуем снова
      usageCache.set(uid, value ? { at: Date.now(), value } : { at: 0, value: c?.value });
      return value ?? c?.value ?? null;
    });
  usageCache.set(uid, { at: c?.at ?? 0, value: c?.value, req });
  return req;
}

type MenuUser = {
  id: string;
  name: string;
  email: string;
  image?: string | null;
  isAnonymous?: boolean | null;
  plan?: string;
  planUntil?: string | null;
};

/**
 * «Войти» для гостей и незалогиненных, аватарка и меню — для зарегистрированных.
 * Наведение мышью или фокус с клавиатуры показывают карточку тарифа и лимитов, нажатие (и касание) — меню,
 * где та же карточка вверху: на телефоне без наведения цифры тоже видны. Escape закрывает.
 */
export default function UserMenu({ compact = false }: { compact?: boolean }) {
  const { data, isPending } = authClient.useSession();
  const locale = useLocale();
  const t = auth[locale].menu;
  // peek — карточка при наведении/фокусе, menu — меню по нажатию
  const [mode, setMode] = useState<"peek" | "menu" | null>(null);
  // Ширина и сдвиг панели: на узком экране она не должна вылезать за левый край
  const [place, setPlace] = useState<{ width: number; shift: number } | null>(null);
  const [usage, setUsage] = useState<{ uid: string; value: UsageSummary | null } | null>(null);
  const router = useRouter();
  const ref = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const cardId = useId();

  useEffect(() => {
    if (mode !== "menu") return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setMode(null);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [mode]);

  // Escape закрывает и карточку, и меню; фокус, если был внутри, возвращаем на аватарку
  useEffect(() => {
    if (!mode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      clearTimeout(timer.current);
      setMode(null);
      if (ref.current?.contains(document.activeElement)) button.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [mode]);

  useEffect(() => () => clearTimeout(timer.current), []);

  if (isPending) return <span className="h-8 w-16" aria-hidden="true" />;
  const user = data?.user as MenuUser | undefined;

  if (!user || user.isAnonymous) {
    return (
      <Link
        href="/login?mode=signin"
        className={`flex items-center rounded-md text-sm text-dim transition-colors hover:text-fg ${compact ? "h-8 px-2" : "h-9 px-3"}`}
      >
        {t.logIn}
      </Link>
    );
  }

  const me = user;
  const plan = effectivePlan(me);
  // undefined — ещё не грузили (заглушки), null — не загрузилось
  const shown = usage?.uid === me.id ? usage.value : usageCache.get(me.id)?.value;

  function show(next: "peek" | "menu") {
    clearTimeout(timer.current);
    const r = button.current?.getBoundingClientRect();
    if (r) {
      const width = Math.min(288, window.innerWidth - 32);
      const left = r.right - width;
      setPlace({ width, shift: left < 16 ? 16 - left : 0 });
    }
    // Меню важнее карточки: наведение не должно его подменять
    setMode((m) => (next === "peek" && m === "menu" ? m : next));
    const uid = me.id;
    fetchUsage(uid).then((value) => setUsage({ uid, value }));
  }

  function hideSoon() {
    clearTimeout(timer.current);
    // Карточку, открытую с клавиатуры, держит фокус: уход мыши её не закрывает (закроют Escape или Tab наружу)
    const focused = document.activeElement;
    if (focused && ref.current?.contains(focused) && focused.matches(":focus-visible")) return;
    // Небольшая пауза: курсор успевает перейти с аватарки на карточку
    timer.current = setTimeout(() => setMode((m) => (m === "peek" ? null : m)), 200);
  }

  const card = <UsageCard usage={shown} plan={plan} />;

  return (
    <div
      ref={ref}
      className="relative"
      onPointerEnter={(e) => {
        if (e.pointerType !== "mouse") return; // касание — это нажатие, его обрабатывает onClick
        clearTimeout(timer.current);
        timer.current = setTimeout(() => show("peek"), 120);
      }}
      onPointerLeave={(e) => e.pointerType === "mouse" && hideSoon()}
      onFocus={(e) => {
        // Фокус с клавиатуры (Tab) — показываем карточку; фокус от щелчка мышью — нет, там будет меню
        const el = e.target as Element;
        if (!mode && el === button.current && el.matches(":focus-visible")) show("peek");
      }}
      onBlur={(e) => {
        if (!ref.current?.contains(e.relatedTarget as Node | null)) {
          clearTimeout(timer.current);
          setMode(null);
        }
      }}
    >
      <button
        ref={button}
        onClick={() => (mode === "menu" ? setMode(null) : show("menu"))}
        aria-expanded={mode === "menu"}
        aria-label={t.account}
        aria-describedby={mode === "peek" ? cardId : undefined}
        className="relative flex h-8 w-8 cursor-pointer items-center justify-center rounded-full transition-transform hover:rotate-6"
      >
        <UserAvatar image={me.image} name={me.name} email={me.email} size={32} />
        {me.plan === "creator" && (
          <Crown
            className="absolute -right-1.5 -top-2 h-4 w-4 rotate-[18deg] fill-[#F9DC0C] text-[#0B0B0B]"
            strokeWidth={1.6}
            aria-label="creator"
          />
        )}
      </button>
      {mode && (
        // tabIndex -1: щелчок по тексту внутри не уводит фокус наружу (иначе onBlur закрыл бы меню).
        // before: — невидимый мостик над панелью, чтобы курсор не «падал» в щель между аватаркой и карточкой
        <div
          id={mode === "peek" ? cardId : undefined}
          tabIndex={-1}
          style={place ? { width: place.width, right: -place.shift } : undefined}
          className="absolute right-0 top-10 z-50 w-72 rounded-xl border border-line-strong bg-panel p-1.5 text-fg shadow-2xl outline-none before:absolute before:inset-x-0 before:-top-2.5 before:h-2.5 before:content-[''] motion-safe:transition-[opacity,translate] motion-safe:duration-150 motion-safe:starting:-translate-y-1 motion-safe:starting:opacity-0"
        >
          {mode === "peek" ? (
            card
          ) : (
            <>
              <div className="flex items-center gap-3 px-3 pb-1 pt-2.5">
                <UserAvatar image={me.image} name={me.name} email={me.email} size={40} />
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{me.name}</p>
                  {!me.email.endsWith(".invalid") && <p className="truncate text-xs text-faint">{me.email}</p>}
                </div>
              </div>
              {card}
              <div className="h-px bg-line" />
              <Link href="/profile" className="mt-1.5 flex items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-raised">
                <CircleUser className="h-4 w-4 text-faint" /> {t.profile}
              </Link>
              <Link href="/app" className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-raised">
                <Film className="h-4 w-4 text-faint" /> {t.projects}
              </Link>
              {/* Статистика рекламы и промокоды — только создателю (страница сама проверяет права) */}
              {me.plan === "creator" && (
                <Link href="/admin" className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-raised">
                  <ChartColumn className="h-4 w-4 text-faint" /> {growth[locale].menu.admin}
                </Link>
              )}
              <button
                onClick={async () => {
                  await authClient.signOut();
                  router.push("/");
                  router.refresh();
                }}
                className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-raised"
              >
                <LogOut className="h-4 w-4 text-faint" /> {t.logOut}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
