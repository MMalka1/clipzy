"use client";

import { type RefObject, useEffect, useEffectEvent, useRef, useState } from "react";
import { MousePointerClick, RotateCcw, Scissors, Shuffle, Undo2, Volume2, VolumeX, X, Zap } from "lucide-react";
import { formatTime } from "@/lib/captions";
import { useReducedMotion } from "@/lib/useReducedMotion";
import { useLocale } from "@/i18n/client";
import av from "@/i18n/dict/av";
import montage from "@/i18n/dict/montage";

/** Край: начало (in) или конец (out) — клипа при обрезке, куска при отметках I/O */
export type Edge = "in" | "out";
/** Отметки I/O для вырезки; key — клип, в котором их поставили (в другом клипе они не действуют) */
export type Marks = { key: string; in: number | null; out: number | null };
/** Чем кончилась вырезка: ok — кусок убран; need — нет отметок; full — уже 50 вырезок; short — от клипа осталось бы меньше секунды */
export type CutResult = { status: "ok"; start: number; end: number } | { status: "need" | "full" | "short" };
/** Вырезка в списке клипа; i — её место в списке (по нему «вернуть») */
export type CutItem = { start: number; end: number; i: number };
/** Фраза клипа в списке «выбрать фразу»; strong — среди самых сильных моментов */
export type ColdPhrase = { start: number; end: number; text: string; strong: boolean };
/**
 * «Холодное начало» включено: что играет первым (время исходника; null — подходящего момента нет), какой это
 * по счёту из предложенных (0 — выбран свой) и сколько их, идёт ли выбор фразы и фразы клипа для него
 */
export type ColdView = {
  range: { start: number; end: number; text: string } | null;
  nth: number;
  count: number;
  picking: boolean;
  phrases: ColdPhrase[];
};

/** Время с десятыми — округлённое: 27.9 в двоичной записи чуть меньше, и formatTime показал бы «0:27.8» */
const ft = (t: number) => formatTime(Math.round(t * 10) / 10 + 1e-6, true);

/**
 * Панель монтажа над таймлайном: границы клипа с точной подгонкой (±0,1 с и ±1 с), отметки I/O и «Вырезать»,
 * список вырезанных кусков с «вернуть». Клавиши I, O, X работают, пока человек не печатает в поле.
 */
export default function MontagePanel({
  clip,
  start,
  end,
  kept,
  trimmed,
  marks,
  cuts,
  onNudge,
  onReset,
  onMark,
  onClearMarks,
  onCut,
  onRestore,
  onSeek,
  speed = 1,
  cold = null,
  onCold,
  onColdNext,
  onColdPick,
  onColdPhrase,
}: {
  /** Выбран клип из подборки — его можно обрезать; иначе монтируется всё видео */
  clip: boolean;
  start: number;
  end: number;
  /** Сколько секунд исходника останется без вырезанных кусков */
  kept: number;
  /** Границы клипа меняли — есть что сбросить */
  trimmed: boolean;
  marks: { in: number | null; out: number | null };
  cuts: CutItem[];
  onNudge: (edge: Edge, delta: number) => void;
  onReset: () => void;
  onMark: (edge: Edge) => void;
  onClearMarks: () => void;
  onCut: () => CutResult;
  /** Вернуть вырезку i (её место в списке клипа); «Отменить» возвращает последнюю */
  onRestore: (i: number) => void;
  onSeek: (t: number) => void;
  /** Скорость клипа: длина — такая, как в готовом видео */
  speed?: number;
  /** «Холодное начало»: null — выключено */
  cold?: ColdView | null;
  /** Включить или выключить; false — включить нечего (в клипе нет подходящего момента) */
  onCold: (on: boolean) => boolean;
  /** «другой момент»: следующий по силе; возвращает его номер и сколько всего */
  onColdNext: () => { nth: number; count: number };
  onColdPick: (on: boolean) => void;
  /** Тизер с этой фразы: выбранный момент (длинная фраза — её сильный кусок) или null — фраза не попадает в клип */
  onColdPhrase: (p: ColdPhrase) => { start: number; end: number } | null;
}) {
  const locale = useLocale();
  const t = montage[locale];
  const c = av[locale].cold;
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  /** Короткая подсказка над панелью (и для экранного диктора) — сама гаснет */
  function say(text: string, error = false) {
    setNote({ text, error });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setNote(null), error ? 3200 : 2200);
  }

  function cut() {
    const r = onCut();
    if (r.status === "ok") say(t.done(ft(r.start), ft(r.end)));
    else say(t[r.status], true);
  }

  function restore(c: CutItem) {
    onRestore(c.i);
    say(t.restored(ft(c.start), ft(c.end)));
  }

  /** «Отменить» — последняя вырезка этого клипа возвращается */
  function undo() {
    const last = cuts.reduce<CutItem | null>((a, c) => (!a || c.i > a.i ? c : a), null);
    if (last) restore(last);
  }

  // Клавиши как в монтажных программах. e.code — физическая клавиша: в русской раскладке I/O/X — это Ш/Щ/Ч.
  // Пока человек печатает (субтитры, хук) или открыто окно поверх редактора, буквы остаются буквами
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.defaultPrevented || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    const el = e.target instanceof HTMLElement ? e.target : null;
    if (el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))) return;
    if (document.querySelector('[aria-modal="true"]')) return;
    if (e.key === "Escape" && cold?.picking) onColdPick(false);
    else if (e.code === "KeyI") onMark("in");
    else if (e.code === "KeyO") onMark("out");
    else if (e.code === "KeyX") cut();
    else return;
    e.preventDefault();
  });
  useEffect(() => {
    const h = (e: KeyboardEvent) => onKey(e);
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  const num = (d: number) => `${d > 0 ? "+" : "−"}${Math.abs(d).toLocaleString(locale === "ru" ? "ru-RU" : "en-US")}`;
  const hasMark = marks.in != null || marks.out != null;
  const btn =
    "flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-line-strong px-2 transition-colors hover:bg-raised disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent";

  /** Граница клипа: время и подгонка −1 / −0,1 / +0,1 / +1 с */
  const edge = (e: Edge) => {
    const label = e === "in" ? t.trimIn : t.trimOut;
    const nudge = (d: number) => (
      <button
        type="button"
        onClick={() => onNudge(e, d)}
        aria-label={t.nudge(label, num(d))}
        title={t.nudge(label, num(d))}
        className="h-full cursor-pointer px-1.5 font-mono text-[10px] text-faint transition-colors hover:bg-raised hover:text-fg"
      >
        {d > 0 ? "+" : "−"}
        {Math.abs(d) === 1 ? "1" : ".1"}
      </button>
    );
    return (
      <span className="flex h-7 items-stretch overflow-hidden rounded-md border border-line-strong">
        {nudge(-1)}
        {nudge(-0.1)}
        <span title={label} className="flex items-center border-x border-line px-1.5 font-mono tabular-nums text-fg">
          {ft(e === "in" ? start : end)}
        </span>
        {nudge(0.1)}
        {nudge(1)}
      </span>
    );
  };

  return (
    <div role="group" aria-label={t.toolbar} className="relative mb-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-[12px]">
      <span className="flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider text-faint">
        <Scissors className="h-3.5 w-3.5" aria-hidden="true" />
        <span className="hidden xl:inline">{t.title}</span>
      </span>

      {clip ? (
        <div role="group" aria-label={t.clip} className="flex flex-wrap items-center gap-1.5">
          {edge("in")}
          <span className="text-faint" aria-hidden="true">
            →
          </span>
          {edge("out")}
          <Length kept={kept} speed={speed} />
          {trimmed && (
            <button type="button" onClick={onReset} title={t.resetHint} className={`${btn} text-dim hover:text-fg`}>
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              {t.reset}
            </button>
          )}
        </div>
      ) : (
        <span className="flex items-center gap-1 text-dim">
          {t.whole} · <Length kept={kept} speed={speed} />
        </span>
      )}

      <span className="hidden h-4 w-px bg-line sm:block" aria-hidden="true" />

      <div role="group" aria-label={t.piece} className="flex flex-wrap items-center gap-1.5">
        {(["in", "out"] as const).map((e) => {
          const at = marks[e];
          return (
            <button
              key={e}
              type="button"
              onClick={() => onMark(e)}
              title={e === "in" ? t.markInHint : t.markOutHint}
              className={`${btn} ${at != null ? "border-signal/70 text-fg" : "text-dim hover:text-fg"}`}
            >
              <kbd className="rounded-[3px] border border-line-strong px-1 font-mono text-[10px] leading-4 text-faint">
                {e === "in" ? "I" : "O"}
              </kbd>
              {at != null ? (
                <span className="font-mono tabular-nums">{t.markAt(e === "in" ? t.markIn : t.markOut, ft(at))}</span>
              ) : e === "in" ? (
                t.markIn
              ) : (
                t.markOut
              )}
            </button>
          );
        })}
        {hasMark && (
          <button
            type="button"
            onClick={onClearMarks}
            aria-label={t.clearMarks}
            title={t.clearMarks}
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-faint transition-colors hover:bg-raised hover:text-fg"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          onClick={cut}
          disabled={!hasMark}
          title={hasMark ? t.cutHint : t.need}
          className={`${btn} border-rec/50 font-medium text-fg enabled:hover:bg-rec/10`}
        >
          <Scissors className="h-3.5 w-3.5 text-rec" aria-hidden="true" />
          {t.cut}
          <kbd className="rounded-[3px] border border-line-strong px-1 font-mono text-[10px] leading-4 text-faint">X</kbd>
        </button>
        <button
          type="button"
          onClick={undo}
          disabled={!cuts.length}
          aria-label={t.undo}
          title={t.undo}
          className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-line-strong text-dim transition-colors hover:bg-raised hover:text-fg disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
        >
          <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>

      <span className="hidden h-4 w-px bg-line sm:block" aria-hidden="true" />

      <div role="group" aria-label={c.title} className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          aria-pressed={Boolean(cold)}
          onClick={() => {
            if (cold) {
              onCold(false);
              say(c.off);
            } else if (!onCold(true)) say(c.none, true);
          }}
          title={c.hint}
          className={`${btn} ${cold ? "border-electric/80 bg-electric/10 text-fg" : "text-dim hover:text-fg"}`}
        >
          <Zap className={`h-3.5 w-3.5 ${cold ? "fill-electric text-electric" : ""}`} aria-hidden="true" />
          {c.title}
        </button>
        {cold?.range && (
          <button
            type="button"
            onClick={() => onSeek(cold.range!.start)}
            aria-label={c.jump(ft(cold.range.start), ft(cold.range.end), cold.range.text)}
            title={cold.range.text}
            className="flex h-7 min-w-0 max-w-[260px] cursor-pointer items-center gap-1.5 rounded-md border border-electric/50 bg-electric/[0.08] px-2 text-dim transition-colors hover:text-fg"
          >
            <span className="shrink-0 font-mono tabular-nums text-fg">
              {ft(cold.range.start)}–{ft(cold.range.end)}
            </span>
            <span className="truncate">{c.quote(cold.range.text)}</span>
          </button>
        )}
        {cold && (
          <>
            <button
              type="button"
              onClick={() => {
                const r = onColdNext();
                say(r.count > 1 ? c.nth(r.nth, r.count) : c.only);
              }}
              disabled={cold.count < 1}
              title={c.nextHint}
              className={`${btn} text-dim hover:text-fg`}
            >
              <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
              {c.next}
            </button>
            <button
              type="button"
              aria-pressed={cold.picking}
              onClick={() => onColdPick(!cold.picking)}
              title={c.pickHint}
              className={`${btn} ${cold.picking ? "border-electric/80 text-fg" : "text-dim hover:text-fg"}`}
            >
              <MousePointerClick className="h-3.5 w-3.5" aria-hidden="true" />
              {c.pick}
            </button>
          </>
        )}
      </div>

      {/* Длинный список вырезок прокручивается вбок, а не растягивает панель; места меньше 200 px — встаёт строкой ниже */}
      {cuts.length > 0 && (
        <ul aria-label={t.cutsLabel} className="flex min-w-[200px] flex-1 gap-1 overflow-x-auto [scrollbar-width:none]">
          {cuts.map((c) => (
            <li
              key={c.i}
              className="flex h-7 shrink-0 items-center overflow-hidden rounded-md border border-rec/40 bg-rec/[0.08]"
            >
              <button
                type="button"
                onClick={() => onSeek(Math.max(start, c.start - 1))}
                aria-label={t.jumpCut(ft(c.start), ft(c.end))}
                className="h-full cursor-pointer px-1.5 font-mono tabular-nums text-dim line-through decoration-rec/70 transition-colors hover:text-fg"
              >
                {ft(c.start)}–{ft(c.end)}
              </button>
              <button
                type="button"
                onClick={() => restore(c)}
                aria-label={t.restoreAria(ft(c.start), ft(c.end))}
                className="h-full cursor-pointer border-l border-rec/30 px-1.5 text-dim transition-colors hover:bg-rec/15 hover:text-fg"
              >
                {t.restore}
              </button>
            </li>
          ))}
        </ul>
      )}

      {/* Выбор фразы для тизера: строка фраз клипа (прокручивается вбок) — или щелчок по фразе на таймлайне.
          min-w-0 — иначе строка растягивается по всем фразам и выталкивает страницу вбок */}
      {cold?.picking && (
        <div className="flex min-w-0 basis-full items-center gap-2">
          <span className="hidden shrink-0 text-dim sm:inline">{c.picking}</span>
          <ul aria-label={c.phrases} className="flex min-w-0 flex-1 gap-1 overflow-x-auto [scrollbar-width:none]">
            {cold.phrases.map((p) => {
              const on = cold.range != null && p.start < cold.range.end && p.end > cold.range.start;
              return (
                <li key={`${p.start}-${p.end}`} className="shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      const r = onColdPhrase(p);
                      if (r) say(c.chosen(ft(r.start), ft(r.end)));
                      else say(c.cutAway, true);
                    }}
                    aria-label={`${c.usePhrase(ft(p.start), p.text)}${p.strong ? ` — ${c.strong}` : ""}`}
                    aria-current={on || undefined}
                    className={`flex h-7 max-w-[240px] cursor-pointer items-center gap-1.5 rounded-md border px-2 transition-colors hover:text-fg ${
                      on ? "border-electric/80 bg-electric/10 text-fg" : "border-line-strong text-dim hover:bg-raised"
                    }`}
                  >
                    <span className="shrink-0 font-mono text-[11px] tabular-nums text-faint">{ft(p.start)}</span>
                    <span className="truncate">{p.text}</span>
                    {p.strong && <Zap className="h-3 w-3 shrink-0 fill-electric text-electric" aria-hidden="true" />}
                  </button>
                </li>
              );
            })}
          </ul>
          <button
            type="button"
            onClick={() => onColdPick(false)}
            aria-label={c.cancel}
            title={c.cancel}
            className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-faint transition-colors hover:bg-raised hover:text-fg"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Подсказка всплывает над панелью и не сдвигает таймлайн */}
      <p
        role="status"
        aria-live="polite"
        className={
          note
            ? `pointer-events-none absolute -top-9 right-0 z-10 rounded-md border bg-raised px-2.5 py-1 text-[12px] shadow-lg ${
                note.error ? "border-rec/50 text-rec" : "border-line-strong text-fg"
              }`
            : "sr-only"
        }
      >
        {note?.text}
      </p>
      {!cuts.length && !cold?.picking && <span className="ml-auto hidden font-mono text-[11px] text-faint xl:inline">{t.keys}</span>}
    </div>
  );
}

/**
 * Края выбранного клипа на таймлайне: тянуть мышью или пальцем, двигать стрелками (Shift — по секунде).
 * Тянем — край липнет к ближайшему слову (snap — допуск в секундах: 8 px таймлайна), с Alt — нет.
 */
export function TrimHandles({
  track,
  duration,
  start,
  end,
  onTrim,
  onGrab,
}: {
  /** Таймлайн: по нему положение указателя переводится во время */
  track: RefObject<HTMLDivElement | null>;
  duration: number;
  start: number;
  end: number;
  onTrim: (edge: Edge, t: number, snap: number) => void;
  /** Начали тянуть — видео встаёт на паузу, кадр идёт за краем */
  onGrab: () => void;
}) {
  const t = montage[useLocale()];
  const [drag, setDrag] = useState<Edge | null>(null);

  function move(edge: Edge, clientX: number, free: boolean) {
    const el = track.current;
    if (!el || !duration) return;
    const r = el.getBoundingClientRect();
    const x = Math.min(Math.max((clientX - r.left) / r.width, 0), 1);
    onTrim(edge, x * duration, free ? 0 : (8 / r.width) * duration);
  }

  return (["in", "out"] as const).map((edge) => {
    const v = edge === "in" ? start : end;
    const label = edge === "in" ? t.trimIn : t.trimOut;
    return (
      <div
        key={edge}
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={Math.round(duration * 10) / 10}
        aria-valuenow={Math.round(v * 10) / 10}
        aria-valuetext={ft(v)}
        title={t.trimHint}
        onPointerDown={(e) => {
          // Своя перетяжка: таймлайн под краем не перематывает и клип не сбрасывает
          e.stopPropagation();
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          e.currentTarget.focus();
          setDrag(edge);
          onGrab();
        }}
        onPointerMove={(e) => {
          e.stopPropagation();
          if (e.currentTarget.hasPointerCapture(e.pointerId)) move(edge, e.clientX, e.altKey);
        }}
        onPointerUp={() => setDrag(null)}
        onLostPointerCapture={() => setDrag(null)}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 1 : 0.1;
          const d =
            e.key === "ArrowLeft" || e.key === "ArrowDown" ? -step : e.key === "ArrowRight" || e.key === "ArrowUp" ? step : 0;
          if (!d) return;
          e.preventDefault();
          e.stopPropagation(); // иначе стрелки ещё и перемотали бы таймлайн
          onTrim(edge, v + d, 0);
        }}
        className={`group absolute -top-1 bottom-0 z-[2] w-3 cursor-ew-resize touch-none outline-none ${
          edge === "in" ? "-translate-x-full" : ""
        }`}
        style={{ left: `${(v / duration) * 100}%` }}
      >
        <span
          aria-hidden="true"
          className={`absolute inset-y-0 w-0.5 bg-signal ${edge === "in" ? "right-0" : "left-0"}`}
        />
        <span
          aria-hidden="true"
          className={`absolute bottom-0 flex h-5 w-2.5 items-center justify-center bg-signal group-focus-visible:outline-2 group-focus-visible:outline-offset-1 group-focus-visible:outline-electric ${
            edge === "in" ? "right-0 rounded-l-[3px]" : "left-0 rounded-r-[3px]"
          }`}
        >
          <span className="h-2.5 w-px bg-on-signal/60" />
        </span>
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute -top-6 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-fg px-1 py-px font-mono text-[10px] text-ink ${
            drag === edge ? "block" : "hidden group-focus-visible:block"
          }`}
        >
          {ft(v)}
        </span>
      </div>
    );
  });
}

// Штриховка вырезанного — красные полосы поверх притушенной волны
const HATCH = "repeating-linear-gradient(-45deg, color-mix(in srgb, var(--color-rec) 70%, transparent) 0 1.5px, transparent 1.5px 5px)";

/** Поверх волны: вырезанные куски штриховкой и отметки I/O (между ними — кусок, который вырежет X) */
export function CutOverlay({
  duration,
  cuts,
  marks,
}: {
  duration: number;
  cuts: { start: number; end: number }[];
  marks: { in: number | null; out: number | null };
}) {
  if (!duration) return null;
  const pct = (x: number) => `${(x / duration) * 100}%`;
  const { in: a, out: b } = marks;
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-12">
      {cuts.map((c) => (
        <div
          key={`${c.start}-${c.end}`}
          className="absolute inset-y-0 border-x border-rec/70"
          style={{
            left: pct(c.start),
            width: `max(2px, ${pct(c.end - c.start)})`,
            backgroundImage: HATCH,
            backgroundColor: "color-mix(in srgb, var(--color-panel) 72%, transparent)",
          }}
        />
      ))}
      {a != null && b != null && b > a && (
        <div
          className="absolute inset-y-0 border-y border-dashed border-signal/70 bg-signal/10"
          style={{ left: pct(a), width: pct(b - a) }}
        />
      )}
      {(
        [
          [a, "I"],
          [b, "O"],
        ] as const
      ).map(([at, key]) =>
        at == null ? null : (
          <div key={key} className="absolute inset-y-0 w-px bg-signal" style={{ left: pct(at) }}>
            <span
              className={`absolute top-0 rounded-[2px] bg-signal px-0.5 font-mono text-[9px] font-semibold leading-3 text-on-signal ${
                key === "I" ? "left-0" : "right-0"
              }`}
            >
              {key}
            </span>
          </div>
        ),
      )}
    </div>
  );
}

/** Длина клипа; на скорости выше 1× — такая, как в готовом видео, с пометкой скорости */
function Length({ kept, speed }: { kept: number; speed: number }) {
  const locale = useLocale();
  const t = montage[locale];
  return (
    <span className="flex items-center gap-1 font-mono tabular-nums text-dim">
      {t.length((kept / speed).toFixed(1))}
      {speed > 1.001 && (
        <span className="rounded bg-raised px-1 text-[10px] text-fg">
          {speed.toLocaleString(locale === "ru" ? "ru-RU" : "en-US", { maximumFractionDigits: 2 })}×
        </span>
      )}
    </span>
  );
}

/**
 * Поверх волны: момент «Холодного начала» синей полосой с подписью «тизер». Пока выбирают фразу — ещё и фразы
 * клипа тонкими рамками: по ним щёлкают (щелчок ловит сам таймлайн)
 */
export function ColdOverlay({
  duration,
  range,
  phrases,
}: {
  duration: number;
  range: { start: number; end: number } | null;
  /** Фразы для выбора; пусто — выбора нет */
  phrases: { start: number; end: number }[];
}) {
  const c = av[useLocale()].cold;
  if (!duration || (!range && !phrases.length)) return null;
  const pct = (x: number) => `${(x / duration) * 100}%`;
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-12">
      {phrases.map((p) => (
        <div
          key={`${p.start}-${p.end}`}
          className="absolute inset-y-1 rounded-[2px] border border-electric/60 bg-electric/[0.07]"
          style={{ left: pct(p.start), width: `max(3px, ${pct(p.end - p.start)})` }}
        />
      ))}
      {range && (
        <div
          className="absolute inset-y-0 border-x-2 border-electric bg-electric/25"
          style={{ left: pct(range.start), width: `max(3px, ${pct(range.end - range.start)})` }}
        >
          <span className="absolute -top-px left-0 rounded-br-[3px] bg-electric px-0.5 font-mono text-[9px] font-semibold uppercase leading-3 text-white">
            {c.badge}
          </span>
        </div>
      )}
    </div>
  );
}

/**
 * Вспышка поверх превью на стыке тизера и клипа (~0,25 с белым, как в готовом видео). Каждая вспышка — новый
 * key, то есть новый элемент и новая анимация. Просят меньше движения — вспышка мягче и короче
 */
export function ColdFlash() {
  const ref = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  useEffect(() => {
    const anim = ref.current?.animate([{ opacity: reduced ? 0.35 : 0.92 }, { opacity: 0 }], {
      duration: reduced ? 180 : 260,
      easing: "ease-out",
      fill: "forwards",
    });
    return () => anim?.cancel();
  }, [reduced]);
  return <div ref={ref} aria-hidden="true" className="pointer-events-none absolute inset-0 z-[5] bg-white opacity-0" />;
}

/**
 * «Звук видео» в разделе «Звук»: громкость самого ролика 0–100 и кнопка «без звука» (0). Музыка и эффекты
 * идут отдельно и не меняются. Выключили и включили — вернётся прежняя громкость.
 */
export function VoiceVolume({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const t = montage[useLocale()].voice;
  const last = useRef(value || 100);
  const muted = value === 0;
  return (
    <div>
      <div className="flex items-center justify-between gap-3 text-sm">
        <label htmlFor="voice-volume" className="text-dim">
          {t.title}
        </label>
        <span className="flex items-center gap-2">
          <span className="font-mono text-xs tabular-nums text-fg">{value}%</span>
          <button
            type="button"
            aria-pressed={muted}
            aria-label={t.mute}
            title={muted ? t.unmute : t.mute}
            onClick={() => {
              if (muted) onChange(last.current);
              else {
                last.current = value;
                onChange(0);
              }
            }}
            className={`flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border transition-colors ${
              muted ? "border-rec/60 bg-rec/10 text-rec" : "border-line-strong text-dim hover:bg-raised hover:text-fg"
            }`}
          >
            {muted ? <VolumeX className="h-3.5 w-3.5" aria-hidden="true" /> : <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />}
          </button>
        </span>
      </div>
      <input
        id="voice-volume"
        type="range"
        min={0}
        max={100}
        value={value}
        aria-describedby="voice-volume-hint"
        onChange={(e) => {
          const v = +e.target.value;
          if (v > 0) last.current = v;
          onChange(v);
        }}
        className="mt-2 w-full cursor-pointer accent-[#ffd60a]"
      />
      <p id="voice-volume-hint" className={`mt-1.5 text-xs leading-relaxed ${muted ? "text-dim" : "text-faint"}`}>
        {muted ? t.off : t.hint}
      </p>
    </div>
  );
}
