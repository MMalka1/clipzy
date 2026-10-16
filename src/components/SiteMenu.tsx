"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type MouseEvent } from "react";
import { ArrowDown } from "lucide-react";
import { useLocale } from "@/i18n/client";
import auth from "@/i18n/dict/auth";
import { authClient } from "@/lib/auth-client";
import { UserAvatar } from "./Avatar";
import { Note } from "./Hand";
import LangSwitch from "./LangSwitch";

type Item = { href: string; label: string };
type Labels = { open: string; close: string; toc: string; lang: string };
type MenuUser = { name: string; email: string; image?: string | null; isAnonymous?: boolean | null };

/**
 * Меню шапки на телефоне и планшете (с lg разделы стоят в шапке строкой): кнопка «три штриха» и лист из тетради
 * в клетку, который свисает из-под шапки на кусочке скотча. На листе — оглавление страницы, а на телефоне ещё язык
 * и вход: в узкой шапке им нет места. Закрывается пунктом, касанием фона, Escape и когда окно стало шире.
 * Пока меню открыто, страница под ним не прокручивается.
 */
export default function SiteMenu({ items, labels, navLabel }: { items: Item[]; labels: Labels; navLabel: string }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  // раздел, к которому ехать, когда меню закроется и прокрутка снова разрешится
  const pending = useRef<HTMLElement | null>(null);
  const panelId = useId();
  const t = auth[useLocale()].menu;
  const { data, isPending } = authClient.useSession();
  const user = data?.user as MenuUser | undefined;
  const member = Boolean(user && !user.isAnonymous);

  useEffect(() => {
    if (!open) return;
    const root = document.documentElement;
    const prev = { overflow: root.style.overflow, gutter: root.style.scrollbarGutter };
    // полоса прокрутки не исчезает (gutter), иначе на компьютере страница дёрнулась бы вбок
    root.style.scrollbarGutter = "stable";
    root.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    const wide = matchMedia("(min-width: 1024px)");
    const onWide = () => wide.matches && setOpen(false);
    document.addEventListener("keydown", onKey);
    wide.addEventListener("change", onWide);
    return () => {
      root.style.overflow = prev.overflow;
      root.style.scrollbarGutter = prev.gutter;
      document.removeEventListener("keydown", onKey);
      wide.removeEventListener("change", onWide);
      const target = pending.current;
      pending.current = null;
      target?.scrollIntoView();
    };
  }, [open]);

  // Раздел этой же страницы: едем к нему, когда меню закрылось и прокрутка снова разрешена, — иначе браузер
  // прыгал бы к якорю, пока страница ещё «заперта» открытым меню
  function go(e: MouseEvent<HTMLAnchorElement>, href: string) {
    const target = href.startsWith("#") ? document.getElementById(href.slice(1)) : null;
    if (target) {
      e.preventDefault();
      history.pushState(null, "", href);
      pending.current = target;
    }
    setOpen(false);
  }

  return (
    <>
      <button
        ref={button}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={open ? labels.close : labels.open}
        className="mnav-btn flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full border border-line-strong transition-colors hover:bg-raised lg:hidden"
      >
        {/* три штриха маркером; открыто — крайние сходятся крестом */}
        <svg viewBox="0 0 24 24" className="h-[22px] w-[22px]" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden="true">
          <path className="mnav-l1" d="M4.5 7.3 C 9 6.5, 14 7.5, 19.5 6.7" />
          <path className="mnav-l2" d="M4.2 12.2 C 8.5 11.6, 13.5 12.6, 17.6 11.9" />
          <path className="mnav-l3" d="M4.6 17.1 C 9.5 17.7, 14 16.7, 19.3 17.3" />
        </svg>
      </button>
      {open && (
        <>
          <div className="mnav-scrim lg:hidden" onClick={() => setOpen(false)} aria-hidden="true" />
          <div id={panelId} className="mnav lg:hidden">
            <nav aria-label={navLabel} className="mnav-sheet notebook">
              <span className="tape -top-4 left-1/2 -translate-x-1/2 -rotate-2" aria-hidden="true" />
              <Note className="mnav-toc">{labels.toc}</Note>
              <ol className="mt-1">
                {items.map((it, i) => (
                  <li key={it.href}>
                    <a href={it.href} onClick={(e) => go(e, it.href)} className="mnav-link">
                      <span className="mnav-no" aria-hidden="true">
                        {String(i + 1).padStart(2, "0")}
                      </span>
                      {it.label}
                      <ArrowDown className="mnav-arrow" aria-hidden="true" />
                    </a>
                  </li>
                ))}
              </ol>
              {/* язык и вход — только там, где их нет в шапке: язык до sm, вход до 380px */}
              <div className="mnav-foot flex flex-wrap items-center justify-between gap-x-4 gap-y-3 sm:hidden">
                <span className="flex items-center gap-3">
                  <span className="font-mono text-[11px] uppercase tracking-wider text-faint">{labels.lang}</span>
                  <LangSwitch />
                </span>
                {!isPending && (
                  <span className="min-[380px]:hidden">
                    {member && user ? (
                      <Link href="/profile" onClick={() => setOpen(false)} className="mnav-pill">
                        <UserAvatar image={user.image} name={user.name} email={user.email} size={28} />
                        {t.profile}
                      </Link>
                    ) : (
                      <Link href="/login?mode=signin" onClick={() => setOpen(false)} className="mnav-pill">
                        {t.logIn}
                      </Link>
                    )}
                  </span>
                )}
              </div>
            </nav>
          </div>
        </>
      )}
    </>
  );
}
