"use client";

import { useEffect, useRef } from "react";
import { ChevronLeft, ChevronRight, Download, LayoutGrid, Lock, Sparkles, X } from "lucide-react";
import { useLocale } from "@/i18n/client";
import clipsDict from "@/i18n/dict/clips";
import { formatTime } from "@/lib/captions";

/** Клип для карточки: номер в подборке (1 — сильнейший), заголовок-хук, границы, длина в готовом рилсе, сила */
export type ClipCard = {
  id: number;
  n: number;
  title: string;
  start: number;
  end: number;
  seconds: number;
  score: number;
  /** во Free из видео уже скачали свои 2 клипа — этот откроется, но скачать его можно только на тарифе */
  locked: boolean;
};

/**
 * «Готово — нашли N рилсов»: сразу после обработки показываем, что из видео вышло несколько клипов, — карточками,
 * сильнейшие первыми. Щелчок по карточке — этот клип в редакторе; «Скачать все» — то же, что в списке клипов.
 * Тот же экран открывает «Все клипы» над видео
 */
export function ClipsFound({
  clips,
  selected,
  bundle,
  busy,
  onPick,
  onAll,
  onClose,
}: {
  clips: ClipCard[];
  selected: number | "all";
  /** «Скачать все» доступно на тарифе (иначе — замок и подсказка Studio, как в списке клипов) */
  bundle: boolean;
  busy: boolean;
  onPick: (id: number) => void;
  onAll: () => void;
  onClose: () => void;
}) {
  const t = clipsDict[useLocale()];
  const first = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    first.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="clips-found-title"
      onClick={(e) => e.target === e.currentTarget && onClose()}
      className="fixed inset-0 z-50 flex items-end justify-center overflow-y-auto bg-black/70 backdrop-blur-sm sm:items-center sm:p-5"
    >
      {/* Лист бумаги на графитовом столе редактора: под скотчем, клипы — карточки на нём */}
      <div className="sheet-paper flex max-h-[92dvh] w-full max-w-3xl flex-col rounded-t-xl sm:rounded-md">
        <span className="sheet-tape max-sm:hidden" aria-hidden="true" />
        <div className="flex items-start gap-3 border-b border-line p-5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-signal/15">
            <Sparkles className="h-4 w-4 text-signal" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="clips-found-title" className="text-[21px] font-extrabold leading-snug tracking-[-0.02em]">
              {t.foundTitle(clips.length)}
            </h2>
            <p className="mt-1 text-sm leading-relaxed text-dim">{t.foundHint}</p>
          </div>
          <button onClick={onClose} aria-label={t.close} className="cursor-pointer text-faint hover:text-fg">
            <X className="h-5 w-5" />
          </button>
        </div>

        <ul className="grid min-h-0 flex-1 grid-cols-1 gap-2.5 overflow-y-auto p-4 sm:grid-cols-2">
          {clips.map((c, i) => {
            const on = c.id === selected;
            return (
              <li key={c.id}>
                <button
                  ref={i === 0 ? first : undefined}
                  onClick={() => onPick(c.id)}
                  className={`clip-card group flex h-full w-full cursor-pointer gap-3 rounded-lg border p-3.5 text-left ${
                    on ? "border-signal ring-2 ring-signal/50" : "border-line hover:border-line-strong"
                  }`}
                >
                  <span
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg font-mono text-[13px] font-semibold ${
                      c.n === 1 ? "bg-signal text-on-signal" : "bg-fg text-ink"
                    }`}
                  >
                    {String(c.n).padStart(2, "0")}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 text-[15px] leading-snug text-fg">{c.title}</span>
                    <span className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px] text-faint">
                      <span>
                        {formatTime(c.start)}–{formatTime(c.end)}
                      </span>
                      <span>·</span>
                      <span className="text-dim">{t.sec(c.seconds)}</span>
                      <span title={t.scoreHint} className="rounded bg-raised px-1 text-dim">
                        {t.score(c.score)}
                      </span>
                      {c.locked && <Lock className="h-3 w-3" aria-label={t.locked} />}
                    </span>
                  </span>
                  <span className="hidden self-center text-[12px] text-faint transition-colors group-hover:text-fg sm:inline">
                    {t.open}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line p-4">
          <button
            onClick={onClose}
            className="h-10 cursor-pointer rounded-lg border border-line-strong px-4 text-[13px] transition-colors hover:bg-raised"
          >
            {t.later}
          </button>
          {clips.length > 1 && (
            <button
              onClick={onAll}
              disabled={busy}
              className="flex h-10 cursor-pointer items-center gap-2 rounded-lg bg-signal px-4 text-[13px] font-semibold text-on-signal transition-opacity hover:opacity-90 disabled:cursor-wait disabled:opacity-60"
            >
              {bundle ? <Download className="h-4 w-4" aria-hidden="true" /> : <Lock className="h-3.5 w-3.5" aria-hidden="true" />}
              {t.downloadAll(clips.length)}
              {!bundle && (
                <span className="rounded bg-on-signal/15 px-1 font-mono text-[10px] uppercase tracking-wider">Studio</span>
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Над видео: какой клип открыт и сколько их всего — «Клип 2 из 7» со стрелками и «Все клипы». Так видно, что из видео
 * вышло несколько рилсов, и листать их можно, не уходя от превью
 */
export function ClipSwitcher({
  index,
  total,
  title,
  onPrev,
  onNext,
  onAll,
}: {
  /** номер открытого клипа с 1; 0 — открыто всё видео */
  index: number;
  total: number;
  title: string;
  onPrev: () => void;
  onNext: () => void;
  onAll: () => void;
}) {
  const t = clipsDict[useLocale()];
  const arrow =
    "flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-dim transition-colors hover:bg-raised hover:text-fg disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent pointer-coarse:h-10 pointer-coarse:w-10";
  return (
    <div className="flex w-full max-w-[560px] items-center gap-1 rounded-lg border border-line bg-panel/80 py-1 pl-1 pr-1.5 text-[13px]">
      <button onClick={onPrev} disabled={index <= 1} aria-label={t.prev} title={t.prev} className={arrow}>
        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
      </button>
      <span className="flex min-w-0 flex-1 items-baseline gap-2 px-1">
        <span className="shrink-0 font-mono text-[12px] text-signal">{index > 0 ? t.clipOf(index, total) : t.whole}</span>
        {index > 0 && <span className="truncate text-dim">{title}</span>}
      </span>
      <button onClick={onNext} disabled={index >= total} aria-label={t.next} title={t.next} className={arrow}>
        <ChevronRight className="h-4 w-4" aria-hidden="true" />
      </button>
      <button
        onClick={onAll}
        title={t.allHint}
        className="flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-line-strong px-2.5 text-[12px] font-medium transition-colors hover:bg-raised pointer-coarse:h-10"
      >
        <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
        {t.all}
      </button>
    </div>
  );
}
