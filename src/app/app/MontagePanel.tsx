"use client";

import { type RefObject, useEffect, useEffectEvent, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  MicOff,
  MousePointerClick,
  MoveHorizontal,
  RotateCcw,
  Scissors,
  Shuffle,
  Trash2,
  Undo2,
  Volume2,
  VolumeX,
  X,
  Zap,
} from "lucide-react";
import { formatTime } from "@/lib/captions";
import { useReducedMotion } from "@/lib/useReducedMotion";
import { useLocale } from "@/i18n/client";
import av from "@/i18n/dict/av";
import montage from "@/i18n/dict/montage";

/** Край клипа: начало (in) или конец (out) */
export type Edge = "in" | "out";
/** Кусок клипа между разрезами (и краями удалённого); removed — удалён из клипа */
export type Piece = { start: number; end: number; removed: boolean };
/** Чем кончился разрез: ok — клип разрезан в at; edge — курсор у края или вне клипа; near — тут уже разрез; full — разрезов слишком много */
export type SplitResult = { status: "ok"; at: number } | { status: "edge" | "near" | "full" };
/**
 * Чем кончилось «Удалить / Вернуть кусок»: ok — удалён, restored — вернулся; none — курсор не на клипе; split — курсор
 * ровно на разрезе (какой из двух кусков — непонятно);
 * whole — клип ещё не резали (удалился бы весь); full — уже 50 вырезок; short — от клипа осталось бы меньше секунды
 */
export type PieceResult =
  | { status: "ok" | "restored"; start: number; end: number }
  | { status: "none" | "split" | "whole" | "full" | "short" };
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

/** Вписанное время → секунды: «1:05», «1:05.3», «65», «1:02:03», с запятой тоже; null — это не время */
function parseTime(s: string) {
  const parts = s.trim().replace(",", ".").split(":");
  if (parts.length > 3 || parts.some((p) => !/^\d+(\.\d*)?$/.test(p))) return null;
  return parts.reduce((acc, p) => acc * 60 + parseFloat(p), 0);
}

/** Край едет сам, пока стрелку держат (шаг — каждые 60 мс) и разгоняется: до 12-го шага по 0,1 с, потом по 0,5, 1 и 2 с */
const HOLD_STEPS: [number, number][] = [
  [12, 0.1],
  [24, 0.5],
  [40, 1],
  [Infinity, 2],
];

/**
 * Край клипа: стрелки «раньше / позже» и время между ними. Нажатие — край на 0,1 с, с Shift — на секунду; держать —
 * край едет сам и разгоняется (шаг виден над временем). Щелчок по времени — вписать своё: 1:05 или 1:05.3
 */
function EdgeControl({
  edge,
  at,
  onNudge,
  onSet,
}: {
  edge: Edge;
  at: number;
  onNudge: (edge: Edge, delta: number) => void;
  onSet: (edge: Edge, t: number) => void;
}) {
  const locale = useLocale();
  const t = montage[locale];
  const label = edge === "in" ? t.trimIn : t.trimOut;
  const [typing, setTyping] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  const [rate, setRate] = useState<number | null>(null); // шаг, пока стрелку держат
  const hold = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Таймер удержания берёт свежий обработчик: край после каждого шага уже другой
  const nudge = useRef(onNudge);
  useEffect(() => {
    nudge.current = onNudge;
  });
  useEffect(() => () => clearTimeout(hold.current), []);

  function stop() {
    clearTimeout(hold.current);
    hold.current = undefined;
    setRate(null);
  }

  function press(dir: -1 | 1, shift: boolean) {
    stop();
    nudge.current(edge, dir * (shift ? 1 : 0.1));
    let n = 0;
    const tick = () => {
      n += 1;
      const d = shift ? 1 : (HOLD_STEPS.find(([k]) => n < k) ?? HOLD_STEPS[HOLD_STEPS.length - 1])[1];
      setRate(d);
      nudge.current(edge, dir * d);
      hold.current = setTimeout(tick, 60);
    };
    hold.current = setTimeout(tick, 400);
  }

  function commit() {
    if (typing == null) return;
    const v = parseTime(typing);
    if (v == null) return setBad(true);
    setTyping(null);
    setBad(false);
    if (Math.abs(v - at) >= 0.05) onSet(edge, v);
  }

  const arrow = (dir: -1 | 1) => {
    const name = dir < 0 ? t.earlier(label) : t.later(label);
    return (
      <button
        type="button"
        aria-label={name}
        title={`${name}. ${t.stepHint}`}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          press(dir, e.shiftKey);
        }}
        onPointerUp={stop}
        onPointerCancel={stop}
        onLostPointerCapture={stop}
        // С клавиатуры (Enter, пробел) — один шаг; мышь и палец шагают в onPointerDown
        onClick={(e) => e.detail === 0 && onNudge(edge, dir * (e.shiftKey ? 1 : 0.1))}
        onContextMenu={(e) => e.preventDefault()} // долгое нажатие на телефоне — не меню
        className="flex h-full w-7 cursor-pointer touch-none select-none items-center justify-center text-dim transition-colors hover:bg-raised hover:text-fg active:bg-raised pointer-coarse:w-10"
      >
        {dir < 0 ? (
          <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        )}
      </button>
    );
  };

  return (
    <span className="relative flex">
      {rate != null && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -top-5 left-1/2 z-[1] -translate-x-1/2 whitespace-nowrap rounded bg-signal px-1 py-px font-mono text-[10px] text-on-signal"
        >
          {t.step(rate.toLocaleString(locale === "ru" ? "ru-RU" : "en-US"))}
        </span>
      )}
      <span className="edge-step flex h-7 items-stretch overflow-hidden rounded-md border border-line-strong pointer-coarse:h-10">
        {arrow(-1)}
        {typing == null ? (
          <button
            type="button"
            onClick={() => setTyping(ft(at))}
            aria-label={t.typeLabel(label, ft(at))}
            title={t.typeHint}
            className="flex min-w-[54px] cursor-text items-center justify-center border-x border-line px-1.5 font-mono tabular-nums text-fg transition-colors hover:bg-raised"
          >
            {ft(at)}
          </button>
        ) : (
          <input
            autoFocus // поле появляется по щелчку человека по времени
            value={typing}
            onChange={(e) => {
              setTyping(e.target.value);
              setBad(false);
            }}
            onFocus={(e) => e.currentTarget.select()}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commit();
              } else if (e.key === "Escape") {
                e.preventDefault();
                setTyping(null);
                setBad(false);
              }
            }}
            // Ушли из поля: понятное время — применяем, непонятное — возвращаем как было
            onBlur={() => (parseTime(typing) == null ? (setTyping(null), setBad(false)) : commit())}
            aria-label={label}
            aria-invalid={bad}
            title={bad ? t.badTime : t.typeHint}
            inputMode="decimal"
            spellCheck={false}
            className={`w-[64px] border-x border-line bg-raised px-1 text-center font-mono tabular-nums outline-none ${
              bad ? "text-rec" : "text-fg"
            }`}
          />
        )}
        {arrow(1)}
      </span>
    </span>
  );
}

/**
 * Высота волны на таймлайне. По ней же всё, что лежит поверх волны (вырезки, тизер и его ручки), — иначе разъедутся.
 * На сенсорном экране волна выше: пальцем попасть легче. Полоска речи (SpeechLane) лежит в нижних 3 px волны —
 * её top меняется вместе с этой высотой
 */
export const WAVE_H = "h-12 pointer-coarse:h-16";

/**
 * Где в видео говорят — тонкая полоска внизу волны: из речи делаются субтитры. Видно сразу, что клип продлили
 * туда, где никто не говорит (заставка, музыка), — субтитров там не будет
 */
export function SpeechLane({ duration, spans }: { duration: number; spans: { start: number; end: number }[] }) {
  if (!duration || !spans.length) return null;
  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 top-[45px] h-[3px] w-full text-dim pointer-coarse:top-[61px]"
      viewBox={`0 0 ${duration} 1`}
      preserveAspectRatio="none"
    >
      {spans.map((s, i) => (
        <rect key={i} x={s.start} y={0} width={Math.max(s.end - s.start, duration / 1500)} height={1} fill="currentColor" />
      ))}
    </svg>
  );
}

/**
 * Панель монтажа над таймлайном — резка как в CapCut: «Разрезать» (S) делит клип там, где курсор, «Удалить кусок» (X)
 * убирает кусок под курсором, на удалённом куске та же кнопка — «Вернуть». Главное — крупно слева; точные края клипа
 * спрятаны под «Края» (на таймлайне их и так тянут мышью). Клавиши работают, пока человек не печатает в поле
 */
export default function MontagePanel({
  clip,
  start,
  end,
  kept,
  trimmed,
  seg,
  atSplit,
  pieces,
  canUndo,
  undoFirst,
  silent = [],
  onSplit,
  onSegment,
  onUndo,
  onNudge,
  onSet,
  onReset,
  onSeek,
  speed = 1,
  cold = null,
  onCold,
  onColdNext,
  onColdPick,
  onColdPhrase,
}: {
  /** Выбран клип из подборки — его края можно двигать; иначе монтируется всё видео */
  clip: boolean;
  start: number;
  end: number;
  /** Сколько секунд исходника останется без удалённых кусков */
  kept: number;
  /** Границы клипа меняли — есть что сбросить */
  trimmed: boolean;
  /** Кусок под курсором (removed — удалён); null — курсор вне клипа */
  seg: Piece | null;
  /** Курсор ровно на разрезе: кусок не выбран — пусть щёлкнут по нужному */
  atSplit: boolean;
  /** Сколько кусков в клипе: 1 — ещё не резали (тогда подсказка, как резать) */
  pieces: number;
  canUndo: boolean;
  /** Ctrl+Z сейчас отменяет резку (последней правили её), а не субтитры */
  undoFirst: () => boolean;
  /** Куски, добавленные к клипу, где никто не говорит: субтитров там не будет — скажем об этом */
  silent?: { start: number; end: number }[];
  onSplit: () => SplitResult;
  onSegment: () => PieceResult;
  /** Отменить последний разрез или удаление; false — отменять нечего */
  onUndo: () => boolean;
  onNudge: (edge: Edge, delta: number) => void;
  /** Край вписали руками (время исходника) */
  onSet: (edge: Edge, t: number) => void;
  onReset: () => void;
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
  const [note, setNote] = useState<{ id: number; text: string; error: boolean } | null>(null);
  const noteSeq = useRef(0);
  const [edges, setEdges] = useState(false); // открыта строка с точными краями клипа
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  /** Короткая подсказка над панелью (и для экранного диктора) — сама гаснет */
  function say(text: string, error = false) {
    setNote({ id: ++noteSeq.current, text, error });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setNote(null), error ? 3200 : 2200);
  }

  function split() {
    const r = onSplit();
    if (r.status === "ok") say(t.splitDone(ft(r.at)));
    else say(r.status === "edge" ? t.splitEdge : r.status === "near" ? t.splitNear : t.splitFull, true);
  }

  function piece() {
    const r = onSegment();
    if (r.status === "ok") say(t.deleted(ft(r.start), ft(r.end)));
    else if (r.status === "restored") say(t.restored(ft(r.start), ft(r.end)));
    else
      say(
        r.status === "whole" ? t.wholePiece : r.status === "none" ? t.noPiece : r.status === "split" ? t.onSplit : t[r.status],
        true,
      );
  }

  function undo() {
    if (onUndo()) say(t.undone);
  }

  // Клавиши как в монтажных программах. e.code — физическая клавиша: в русской раскладке S/X — это Ы/Ч.
  // Пока человек печатает (субтитры, хук) или открыто окно поверх редактора, буквы остаются буквами
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.defaultPrevented || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    const el = e.target instanceof HTMLElement ? e.target : null;
    if (el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))) return;
    if (document.querySelector('[aria-modal="true"]')) return;
    if (e.key === "Escape" && cold?.picking) onColdPick(false);
    else if (e.code === "KeyS") split();
    else if (e.code === "KeyX") piece();
    else return;
    e.preventDefault();
  });
  useEffect(() => {
    const h = (e: KeyboardEvent) => onKey(e);
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  // Ctrl+Z сразу после разреза или удаления отменяет их, а не правку субтитров (у той свой Ctrl+Z — он ниже по очереди:
  // наш слушатель — на фазе захвата и дальше событие не пускает). Правили субтитры позже — Ctrl+Z их
  const onUndoKey = useEffectEvent((e: KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.code !== "KeyZ") return;
    const el = e.target;
    if (el instanceof Element && el.closest("input, textarea, select, [contenteditable='true']")) return;
    if (document.querySelector('[aria-modal="true"]') || !undoFirst()) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    undo();
  });
  useEffect(() => {
    const h = (e: KeyboardEvent) => onUndoKey(e);
    window.addEventListener("keydown", h, true);
    return () => window.removeEventListener("keydown", h, true);
  }, []);

  // На сенсорном экране все кнопки — 40 px: под палец. Главные (резка) — 40 px и в узком окне
  const btn =
    "flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-line-strong px-2 transition-colors hover:bg-raised disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent pointer-coarse:h-10";
  const icon =
    "flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md border border-line-strong text-dim transition-colors hover:bg-raised hover:text-fg disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent pointer-coarse:h-10 pointer-coarse:w-10";
  const big =
    "flex h-8 cursor-pointer items-center gap-2 rounded-md border px-3 text-[13px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 max-lg:h-10 pointer-coarse:h-10";
  const kbd = "hidden rounded-[3px] border border-line-strong px-1 font-mono text-[10px] leading-4 text-dim pointer-fine:block";
  const removed = seg?.removed ?? false;

  return (
    <div
      role="group"
      aria-label={t.toolbar}
      // Щёлкнули мышью — фокус с кнопки снимаем: иначе следующий Пробел (play/pause) нажмёт её ещё раз и, например,
      // удалит следующий кусок. С клавиатуры (Tab, Enter) фокус остаётся — detail у такого щелчка 0
      onClick={(e) => {
        if (e.detail > 0) (e.target as Element).closest("button")?.blur();
      }}
      className="relative mb-2 flex flex-col gap-2 text-[12px]"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {/* Резка: разрезать, удалить (или вернуть) кусок под курсором, отменить */}
        <div role="group" aria-label={t.cutTools} className="flex items-center gap-1.5">
          <button type="button" onClick={split} title={t.splitHint} className={`${big} border-line-strong bg-raised text-fg hover:bg-hover`}>
            <Scissors className="h-4 w-4" aria-hidden="true" />
            {t.split}
            <kbd className={kbd}>S</kbd>
          </button>
          <button
            type="button"
            onClick={piece}
            disabled={!seg && !atSplit}
            aria-label={seg ? `${removed ? t.restorePiece : t.deletePiece} ${ft(seg.start)}–${ft(seg.end)}` : undefined}
            title={removed ? t.restoreHint : t.deleteHint}
            className={`${big} ${
              removed
                ? "border-signal/60 text-fg enabled:hover:bg-signal/10"
                : "border-rec/50 text-fg enabled:hover:bg-rec/10"
            }`}
          >
            {removed ? (
              <RotateCcw className="h-4 w-4 text-signal" aria-hidden="true" />
            ) : (
              <Trash2 className="h-4 w-4 text-rec" aria-hidden="true" />
            )}
            {removed ? t.restorePiece : t.deletePiece}
            <kbd className={kbd}>X</kbd>
          </button>
          <button type="button" onClick={undo} disabled={!canUndo} aria-label={t.undo} title={t.undoHint} className={`${icon} h-8 w-8 max-lg:h-10 max-lg:w-10`}>
            <Undo2 className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <span className="hidden h-4 w-px bg-line sm:block" aria-hidden="true" />

        {/* «Холодное начало»: включить; включено — момент (щелчок — к нему), «другой» и «выбрать фразу» значками.
            На телефоне — в одну строку: момент сжимается (цитата обрезается), и таймлайн не уезжает вниз */}
        <div role="group" aria-label={c.title} className="flex min-w-0 flex-wrap items-center gap-1.5 max-lg:flex-nowrap">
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
            className={`${btn} shrink-0 whitespace-nowrap ${cold ? "border-electric/80 bg-electric/10 text-fg" : "text-dim hover:text-fg"}`}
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
              className="flex h-7 min-w-0 max-w-[220px] cursor-pointer items-center gap-1.5 rounded-md border border-electric/50 bg-electric/[0.08] px-2 text-dim transition-colors hover:text-fg pointer-coarse:h-10"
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
                aria-label={c.next}
                title={`${c.next}. ${c.nextHint}`}
                className={icon}
              >
                <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-pressed={cold.picking}
                onClick={() => onColdPick(!cold.picking)}
                aria-label={c.pick}
                title={`${c.pick}. ${c.pickHint}`}
                className={`${icon} ${cold.picking ? "border-electric/80 text-fg" : ""}`}
              >
                <MousePointerClick className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </>
          )}
        </div>

        {/* Пока не резали — одна строчка, как это делается. Место под неё есть всегда (basis-0: ряд из-за неё не
            переносится), поэтому после первого разреза кнопки не прыгают */}
        <span className="hidden min-w-0 flex-1 basis-0 truncate text-dim sm:block" title={pieces <= 1 ? t.howTo : undefined}>
          {pieces <= 1 ? t.howTo : ""}
        </span>

        {/* Справа: длина рилса и точные края клипа (по кнопке) */}
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          {silent.map((r) => (
            <button
              key={`${r.start}-${r.end}`}
              type="button"
              onClick={() => onSeek(r.start)}
              title={t.silentHint}
              className="flex h-7 cursor-pointer items-center gap-1.5 rounded-md bg-raised px-2 text-dim transition-colors hover:text-fg pointer-coarse:h-10"
            >
              <MicOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {t.silent(ft(r.start), ft(r.end))}
            </button>
          ))}
          {!clip && <span className="text-dim">{t.whole} ·</span>}
          <Length kept={kept} speed={speed} />
          {clip && (
            <button
              type="button"
              aria-expanded={edges}
              onClick={() => setEdges(!edges)}
              title={t.edgesHint}
              className={`${btn} relative ${edges ? "bg-raised text-fg" : "text-dim hover:text-fg"}`}
            >
              <MoveHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              {t.edges}
              <ChevronDown className={`h-3 w-3 transition-transform ${edges ? "rotate-180" : ""}`} aria-hidden="true" />
              {/* Края двигали — точка: там же «Сбросить» */}
              {trimmed && <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-signal" aria-hidden="true" />}
            </button>
          )}
        </div>
      </div>

      {/* Точные края клипа: стрелки с разгоном и время, которое можно вписать */}
      {clip && edges && (
        <div role="group" aria-label={t.clip} className="flex flex-wrap items-center gap-1.5">
          <span className="text-faint">{t.from}</span>
          <EdgeControl edge="in" at={start} onNudge={onNudge} onSet={onSet} />
          <span className="text-faint">{t.to}</span>
          <EdgeControl edge="out" at={end} onNudge={onNudge} onSet={onSet} />
          {trimmed && (
            <button type="button" onClick={onReset} title={t.resetHint} className={`${btn} text-dim hover:text-fg`}>
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              {t.reset}
            </button>
          )}
          <span className="hidden text-faint md:inline">{t.edgesDrag}</span>
        </div>
      )}

      {/* Выбор фразы для тизера: строка фраз клипа (прокручивается вбок) — или щелчок по фразе на таймлайне.
          min-w-0 — иначе строка растягивается по всем фразам и выталкивает страницу вбок */}
      {cold?.picking && (
        <div className="flex min-w-0 items-center gap-2">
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
                    className={`flex h-7 max-w-[240px] cursor-pointer items-center gap-1.5 rounded-md border px-2 transition-colors hover:text-fg pointer-coarse:h-10 ${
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
            className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-faint transition-colors hover:bg-raised hover:text-fg pointer-coarse:h-10 pointer-coarse:w-10"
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
            ? `pointer-events-none absolute bottom-full left-0 z-10 mb-1.5 rounded-md border bg-raised px-2.5 py-1 text-[12px] shadow-lg ${
                note.error ? "border-rec/50 text-rec" : "border-line-strong text-fg"
              }`
            : "sr-only"
        }
      >
        {note && <span key={note.id}>{note.text}</span>}
      </p>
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
        // Зона захвата — снаружи клипа (внутри щелчок перематывает); под палец она шире
        className={`group absolute -top-1 bottom-0 z-[2] w-3 cursor-ew-resize touch-none outline-none pointer-coarse:w-7 ${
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
          className={`absolute bottom-0 flex h-5 w-2.5 items-center justify-center bg-signal group-focus-visible:outline-2 group-focus-visible:outline-offset-1 group-focus-visible:outline-electric pointer-coarse:h-6 pointer-coarse:w-3.5 ${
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

/**
 * Поверх волны: удалённые куски штриховкой, разрезы белыми чертами с «зарубкой» сверху и рамка вокруг куска под
 * курсором — его уберёт (или вернёт) «Удалить кусок». Рамка — только когда клип уже разрезан: выбирать есть из чего
 */
export function CutOverlay({
  duration,
  cuts,
  splits,
  active,
}: {
  duration: number;
  cuts: { start: number; end: number }[];
  splits: number[];
  active: Piece | null;
}) {
  if (!duration) return null;
  const pct = (x: number) => `${(x / duration) * 100}%`;
  return (
    <div aria-hidden="true" className={`pointer-events-none absolute inset-x-0 top-0 ${WAVE_H}`}>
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
      {active && (
        <div
          className={`absolute inset-y-0 rounded-[3px] border-2 ${active.removed ? "border-signal/80" : "border-fg/80"}`}
          style={{ left: pct(active.start), width: `max(4px, ${pct(active.end - active.start)})` }}
        />
      )}
      {splits.map((at) => (
        <div key={at} className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-fg" style={{ left: pct(at) }}>
          <span className="absolute -top-1 left-1/2 h-2 w-2 -translate-x-1/2 rotate-45 rounded-[1px] bg-fg" />
        </div>
      ))}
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
    <div aria-hidden="true" className={`pointer-events-none absolute inset-x-0 top-0 ${WAVE_H}`}>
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
 * Тизер «Холодного начала» можно поправить руками прямо на таймлайне: тянуть целиком (длина та же) или за края
 * (1–4 с); стрелки — по 0,1 с, Shift — по секунде. Край липнет к словам (snap — 8 px таймлайна), с Alt — нет.
 * Подгонку к краям клипа и вырезанному делает редактор (onAdjust → fitCold), здесь — только жесты
 */
export function ColdHandles({
  track,
  duration,
  start,
  end,
  onAdjust,
  onGrab,
  onTap,
}: {
  track: RefObject<HTMLDivElement | null>;
  duration: number;
  start: number;
  end: number;
  /** move — t это новое начало тизера, len — его длина, когда взяли; in/out — новое положение края */
  onAdjust: (kind: "move" | Edge, t: number, snap: number, len?: number) => void;
  /** Тизер потянули — видео на паузу, кадр идёт за ним */
  onGrab: () => void;
  /** Щёлкнули по тизеру, не сдвинув, — как щелчок по таймлайну: курсор туда */
  onTap: (clientX: number) => void;
}) {
  const c = av[useLocale()].cold;
  // Что тянут; grab — сколько секунд от начала тизера до пальца; len — длина, когда взяли: по дороге тизер
  // укорачивается у вырезанных пауз (fitCold), а за ними снова прежний; x0/moved — щелчок это или перетяжка
  const [drag, setDrag] = useState<{ kind: "move" | Edge; grab: number; len: number; x0: number; moved: boolean } | null>(
    null,
  );
  if (!duration) return null;
  const pct = (x: number) => `${(x / duration) * 100}%`;

  function at(clientX: number) {
    const el = track.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { t: Math.min(Math.max((clientX - r.left) / r.width, 0), 1) * duration, px: r.width };
  }

  const slider = (kind: "move" | Edge, v: number, label: string) => ({
    role: "slider" as const,
    tabIndex: 0,
    "aria-label": label,
    "aria-valuemin": 0,
    "aria-valuemax": Math.round(duration * 10) / 10,
    "aria-valuenow": Math.round(v * 10) / 10,
    "aria-valuetext": kind === "move" ? `${ft(start)}–${ft(end)}` : ft(v),
    title: c.dragHint,
    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
      // Своя перетяжка: таймлайн под тизером не перематывает
      e.stopPropagation();
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      e.currentTarget.focus();
      const p = at(e.clientX);
      setDrag({ kind, grab: p ? p.t - start : 0, len: end - start, x0: e.clientX, moved: false });
    },
    onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
      e.stopPropagation();
      if (!drag || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
      // Дрожь руки при щелчке — ещё не перетяжка
      if (!drag.moved) {
        if (Math.abs(e.clientX - drag.x0) < 3) return;
        setDrag({ ...drag, moved: true });
        onGrab();
      }
      const p = at(e.clientX);
      if (!p) return;
      onAdjust(kind, kind === "move" ? p.t - drag.grab : p.t, e.altKey ? 0 : (8 / p.px) * duration, drag.len);
    },
    onPointerUp: (e: React.PointerEvent<HTMLDivElement>) => {
      if (drag && !drag.moved) onTap(e.clientX);
      setDrag(null);
    },
    onLostPointerCapture: () => setDrag(null),
    onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => {
      const step = e.shiftKey ? 1 : 0.1;
      const d =
        e.key === "ArrowLeft" || e.key === "ArrowDown" ? -step : e.key === "ArrowRight" || e.key === "ArrowUp" ? step : 0;
      if (!d) return;
      e.preventDefault();
      e.stopPropagation(); // иначе стрелки ещё и перемотали бы видео
      onAdjust(kind, (kind === "out" ? end : start) + d, 0);
    },
  });

  return (
    <>
      {/* Тело тизера: тянуть целиком */}
      <div
        {...slider("move", start, c.moveLabel)}
        className={`group absolute top-0 z-[3] ${WAVE_H} touch-none outline-none ${drag?.kind === "move" ? "cursor-grabbing" : "cursor-grab"}`}
        style={{ left: pct(start), width: `max(6px, ${pct(end - start)})` }}
      >
        <span
          aria-hidden="true"
          className="absolute inset-0 rounded-[2px] ring-electric/90 group-hover:bg-electric/10 group-focus-visible:ring-2"
        />
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute -top-6 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-electric px-1 py-px font-mono text-[10px] text-white ${
            drag?.moved ? "block" : "hidden group-focus-visible:block"
          }`}
        >
          {ft(start)}–{ft(end)} · {c.length((Math.round((end - start) * 10) / 10).toLocaleString())}
        </span>
      </div>
      {/* Края тизера: начало и конец */}
      {(["in", "out"] as const).map((edge) => {
        const v = edge === "in" ? start : end;
        return (
          <div
            key={edge}
            {...slider(edge, v, edge === "in" ? c.inLabel : c.outLabel)}
            // Под палец зона шире и уходит наружу от тизера (заходит внутрь на 4 px): короткий тизер на длинном
            // видео — пара пикселей, и края иначе легли бы друг на друга. Ручка — ровно на краю
            className={`group absolute top-0 z-[4] ${WAVE_H} w-3 -translate-x-1/2 cursor-ew-resize touch-none outline-none pointer-coarse:w-7 ${
              edge === "in" ? "pointer-coarse:-translate-x-[calc(100%_-_4px)]" : "pointer-coarse:-translate-x-1"
            }`}
            style={{ left: pct(v) }}
          >
            <span
              aria-hidden="true"
              className={`absolute left-1/2 top-1/2 flex h-6 w-2.5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-[3px] bg-electric shadow group-focus-visible:outline-2 group-focus-visible:outline-offset-1 group-focus-visible:outline-white pointer-coarse:h-8 pointer-coarse:w-3 ${
                edge === "in" ? "pointer-coarse:left-[calc(100%_-_4px)]" : "pointer-coarse:left-1"
              }`}
            >
              <span className="h-3 w-px bg-white/70" />
            </span>
          </div>
        );
      })}
    </>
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
