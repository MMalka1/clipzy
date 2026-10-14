"use client";

import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type SetStateAction,
} from "react";
import { Check, ChevronLeft, ChevronRight, Combine, Plus, RotateCcw, Scissors, Search, Trash2, Undo2, WholeWord, X } from "lucide-react";
import {
  MAX_PHRASE_WORDS,
  findRegExp,
  formatTime,
  freeSlot,
  insertSegment,
  manualSegment,
  mergeSegments,
  nextSegmentId,
  nudgeSegment,
  replaceInSegments,
  retextSegment,
  roomAround,
  segmentText,
  segmentsSignature,
  splitSegment,
  tokenize,
} from "@/lib/captions";
import type { Phrase } from "@/lib/engine";
import { useReducedMotion } from "@/lib/useReducedMotion";
import { useLocale } from "@/i18n/client";
import editor from "@/i18n/dict/editor";
import subs from "@/i18n/dict/subs";
import type { SubsEntry } from "@/lib/project-save";

type SubsDict = (typeof subs)["ru"];
type EditorDict = (typeof editor)["ru"];
type Change = (fn: (list: Phrase[]) => Phrase[], tag?: string) => void;

/* ——— Правки в браузере: по ключу на проект и язык ——— */

const STORE = "clipzy:subs:v1:";
type Stored = { base: string; at: number; list: Phrase[] };

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Сохранённое могли испортить руками или старой версией сайта — берём только целые фразы */
function validList(v: unknown): v is Phrase[] {
  return (
    Array.isArray(v) &&
    v.length <= 20000 &&
    v.every(
      (p) =>
        p &&
        isNum(p.id) &&
        isNum(p.start) &&
        isNum(p.end) &&
        Array.isArray(p.words) &&
        p.words.length > 0 &&
        p.words.every((w: unknown) => {
          const x = w as { text?: unknown; start?: unknown; end?: unknown } | null;
          return x != null && typeof x.text === "string" && isNum(x.start) && isNum(x.end);
        }),
    )
  );
}

function loadSubs(job: string, lang: string, base: string): Phrase[] | null {
  try {
    const raw = localStorage.getItem(`${STORE}${job}:${lang}`);
    if (!raw) return null;
    const data = JSON.parse(raw) as Partial<Stored> | null;
    // Правки подходят, только если движок отдал ту же расшифровку, к которой их делали
    return data?.base === base && validList(data.list) ? data.list : null;
  } catch {
    return null;
  }
}

/** Освобождаем место: убираем старшую половину правок других проектов */
function pruneSubs(keep: string) {
  const found: [string, number][] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k?.startsWith(STORE) || k === keep) continue;
    let at = 0;
    try {
      at = Number((JSON.parse(localStorage.getItem(k) ?? "{}") as Partial<Stored>).at) || 0;
    } catch {
      // битая запись — уйдёт первой
    }
    found.push([k, at]);
  }
  found
    .sort((a, b) => a[1] - b[1])
    .slice(0, Math.ceil(found.length / 2))
    .forEach(([k]) => localStorage.removeItem(k));
}

/** Правки языка для сохранения проекта: неизменённая фраза — её id, изменённая или новая — целиком.
 *  Так и у часового видео с парой правок это килобайты, а не весь список */
function packList(base: Phrase[], cur: Phrase[]): unknown[] {
  const byId = new Map(base.map((p) => [p.id, p]));
  return cur.map((p) => {
    const b = byId.get(p.id);
    return b && (b === p || JSON.stringify(b) === JSON.stringify(p)) ? p.id : p;
  });
}

/** Обратно: id — фраза расшифровки, объект — своя. Не сходится (правки к другой расшифровке) — null */
function unpackList(base: Phrase[], seq: unknown[]): Phrase[] | null {
  const byId = new Map(base.map((p) => [p.id, p]));
  const out: Phrase[] = [];
  for (const x of seq) {
    const p = typeof x === "number" ? byId.get(x) : (x as Phrase);
    if (!p) return null;
    out.push(p);
  }
  return validList(out) ? out : null;
}

/** list null — правок нет (вернули как было): запись удаляем */
function saveSubs(job: string, lang: string, base: string, list: Phrase[] | null) {
  const key = `${STORE}${job}:${lang}`;
  try {
    if (!list) {
      localStorage.removeItem(key);
      return;
    }
    const raw = JSON.stringify({ base, at: Date.now(), list } satisfies Stored);
    try {
      localStorage.setItem(key, raw);
    } catch {
      pruneSubs(key);
      localStorage.setItem(key, raw);
    }
  } catch {
    // Хранилище недоступно (приватный режим, запрет сайта) — правки живут до перезагрузки страницы
  }
}

/* ——— Состояние правок: список текущего языка, отмена, «Вернуть как было», сохранение ——— */

type Base = Record<string, { list: Phrase[]; sig: string }>;

/**
 * Правка субтитров для редактора. Фразы лежат в состоянии Editor (phrases — оригинал, translated[lang] —
 * перевод): их же читают превью и экспорт, поэтому свои субтитры и правки сразу видны везде.
 * adopt — фразы пришли от движка: запоминаем их как «было» и подставляем сохранённые правки, если подходят
 * (saved — из сохранённого проекта, иначе — из браузера). pack — правки всех языков для сохранения проекта.
 */
export function useSubtitleEdits({
  jobId,
  lang,
  phrases,
  translated,
  setPhrases,
  setTranslated,
}: {
  jobId: string | null;
  lang: string;
  phrases: Phrase[];
  translated: Record<string, Phrase[]>;
  setPhrases: Dispatch<SetStateAction<Phrase[]>>;
  setTranslated: Dispatch<SetStateAction<Record<string, Phrase[]>>>;
}) {
  const list = lang === "orig" ? phrases : (translated[lang] ?? phrases);
  const [base, setBase] = useState<Base>({});
  const [depth, setDepth] = useState<Record<string, number>>({});
  const history = useRef<Record<string, { list: Phrase[]; tag?: string }[]>>({});
  const dirty = useRef(new Set<string>());
  // Список «прямо сейчас»: два изменения в одном такте (ввод и сразу «Разделить») не теряют друг друга
  const now = useRef({ lang, list });
  useLayoutEffect(() => {
    now.current = { lang, list };
  }, [lang, list]);

  // Правки — в браузер, как только попали в состояние. Сам ввод уже притормаживает черновик в строке
  useEffect(() => {
    if (!jobId || !dirty.current.size) return;
    for (const l of dirty.current) {
      const cur = l === "orig" ? phrases : translated[l];
      const b = base[l];
      if (cur && b) saveSubs(jobId, l, b.sig, cur === b.list ? null : cur);
    }
    dirty.current.clear();
  }, [jobId, phrases, translated, base]);

  /** saved: правки языка из сохранённого проекта; null — проект сохранён, а этот язык не правили;
   *  undefined — сохранённого проекта нет (тогда — старая запись правок в браузере) */
  const adopt = useCallback((job: string, l: string, engine: Phrase[], saved?: SubsEntry | null) => {
    const sig = segmentsSignature(engine);
    if (l === "orig") {
      // Новый проект: история и переводы прошлого не нужны
      history.current = {};
      dirty.current.clear();
      setDepth({});
      setBase({ orig: { list: engine, sig } });
    } else {
      history.current[l] = [];
      setDepth((d) => ({ ...d, [l]: 0 }));
      setBase((b) => ({ ...b, [l]: { list: engine, sig } }));
    }
    // Сохранённый проект (сервер или браузер — что новее) главнее старой записи только этого языка: и когда в нём
    // есть правки, и когда их нет (правки откатили на другом устройстве — старая запись их не вернёт)
    if (saved !== undefined) {
      const restored = saved && saved.sig === sig ? unpackList(engine, saved.seq) : null;
      dirty.current.add(l); // старую запись браузера — в то же состояние (без правок — удалится)
      return restored ?? engine;
    }
    return loadSubs(job, l, sig) ?? engine;
  }, []);

  /** Правки всех языков. keep — сохранённые раньше правки языков, которые в этот раз ещё не открывали */
  const pack = useCallback(
    (keep: Record<string, SubsEntry>) => {
      const out: Record<string, SubsEntry> = {};
      for (const [l, e] of Object.entries(keep)) if (!base[l]) out[l] = e;
      for (const [l, b] of Object.entries(base)) {
        const cur = l === "orig" ? phrases : translated[l];
        if (cur && cur !== b.list) out[l] = { sig: b.sig, seq: packList(b.list, cur) };
      }
      return out;
    },
    [base, phrases, translated],
  );

  const apply = useCallback(
    (l: string, next: Phrase[]) => {
      now.current = { lang: l, list: next };
      if (l === "orig") setPhrases(next);
      else setTranslated((t) => ({ ...t, [l]: next }));
      dirty.current.add(l);
    },
    [setPhrases, setTranslated],
  );

  /** tag — правки с одной меткой подряд (ввод в одной строке, сдвиг одной границы) отменяются одним шагом */
  const change = useCallback<Change>(
    (fn, tag) => {
      const { lang: l, list: cur } = now.current;
      const next = fn(cur);
      if (next === cur) return;
      const h = (history.current[l] ??= []);
      if (!tag || h[h.length - 1]?.tag !== tag) {
        h.push({ list: cur, tag });
        if (h.length > 60) h.shift();
      }
      apply(l, next);
      setDepth((d) => (d[l] === h.length ? d : { ...d, [l]: h.length }));
    },
    [apply],
  );

  const undo = useCallback(() => {
    const l = now.current.lang;
    const h = history.current[l];
    const prev = h?.pop();
    if (!prev) return;
    apply(l, prev.list);
    setDepth((d) => ({ ...d, [l]: h.length }));
  }, [apply]);

  const b = base[lang];
  // Через change — значит, и «Вернуть как было» можно отменить
  const reset = useCallback(() => {
    if (b) change(() => b.list);
  }, [b, change]);

  return { list, adopt, pack, change, undo, reset, canUndo: (depth[lang] ?? 0) > 0, edited: Boolean(b) && list !== b.list };
}

/* ——— Список субтитров (вкладка «Текст») ——— */

type Caret = number | "end" | "all";

/** Действия строки: один постоянный объект на список — строки не перерисовываются от каждого кадра превью */
type RowActions = {
  register: (id: number, el: HTMLTextAreaElement | null) => void;
  text: (id: number, text: string, tag: string) => void;
  restore: (snap: Phrase, tag: string) => void;
  remove: (id: number, focus: "next" | "prev" | null) => void;
  split: (id: number, at: number, focus: boolean) => void;
  merge: (id: number, focus: boolean) => void;
  nudge: (id: number, edge: "start" | "end", delta: number) => void;
  addAfter: (id: number) => void;
  seek: (t: number) => void;
  focused: (p: Phrase) => void;
  blurred: (id: number) => void;
  move: (id: number, dir: 1 | -1, caret: Caret) => boolean;
  cancelFresh: (id: number) => boolean;
  wordsOk: (id: number) => void;
};

/** Заменить фразу id результатом f: null — удалить, массив — несколько фраз на её месте */
function editAt(list: Phrase[], id: number, f: (p: Phrase, i: number) => Phrase | Phrase[] | null): Phrase[] {
  const i = list.findIndex((p) => p.id === id);
  if (i < 0) return list;
  const q = f(list[i], i);
  if (q === list[i]) return list;
  return [...list.slice(0, i), ...(q == null ? [] : Array.isArray(q) ? q : [q]), ...list.slice(i + 1)];
}

/** Клик мышью ставит курсор в поле; пальцем — нет: иначе после каждого действия выскакивала бы клавиатура */
const wantsFocus = (e: ReactMouseEvent) =>
  e.detail === 0 || (typeof matchMedia !== "undefined" && matchMedia("(pointer: fine)").matches);

const LOW = 0.45; // ниже — слово распознано неуверенно (как в редакторе раньше)

type Props = {
  /** Все фразы текущего языка (весь ролик, по времени) */
  list: Phrase[];
  /** Фрагмент: выбранный клип или всё видео */
  rangeStart: number;
  rangeEnd: number;
  duration: number;
  activeId: number | null;
  playing: boolean;
  removeFillers: boolean;
  edited: boolean;
  canUndo: boolean;
  onChange: Change;
  onUndo: () => void;
  onReset: () => void;
  onSeek: (t: number, pause?: boolean) => void;
  /** Время плеера — функцией, чтобы список не перерисовывался на каждом кадре */
  now: () => number;
};

function PhraseList({
  list,
  rangeStart,
  rangeEnd,
  duration,
  activeId,
  playing,
  removeFillers,
  edited,
  canUndo,
  onChange,
  onUndo,
  onReset,
  onSeek,
  now,
}: Props) {
  const locale = useLocale();
  const d = subs[locale];
  const te = editor[locale];
  const uid = useId();
  const reduced = useReducedMotion();

  const [findOpen, setFindOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [repl, setRepl] = useState("");
  const [whole, setWhole] = useState(false);
  const [notice, setNotice] = useState("");
  const [focusedId, setFocusedId] = useState<number | null>(null);

  const visible = useMemo(() => list.filter((p) => p.end > rangeStart && p.start < rangeEnd), [list, rangeStart, rangeEnd]);
  const find = useMemo(() => (findOpen ? findRegExp(query, whole) : null), [findOpen, query, whole]);
  // Строка, в которой печатают, не пропадает из поиска, даже если уже не совпадает
  const shown = useMemo(
    () => (find ? visible.filter((p) => p.id === focusedId || find.test(segmentText(p))) : visible),
    [find, visible, focusedId],
  );
  const total = useMemo(() => {
    if (!find) return 0;
    const g = new RegExp(find.source, `${find.flags}g`);
    return list.reduce((n, p) => n + (segmentText(p).match(g)?.length ?? 0), 0);
  }, [find, list]);
  const mergeable = useMemo(
    () =>
      new Set(
        visible
          .filter((p, i) => i + 1 < visible.length && p.words.length + visible[i + 1].words.length <= MAX_PHRASE_WORDS)
          .map((p) => p.id),
      ),
    [visible],
  );

  // Последние значения для постоянных обработчиков
  const latest = useRef({ list, shown, rangeStart, rangeEnd, duration, playing });
  useLayoutEffect(() => {
    latest.current = { list, shown, rangeStart, rangeEnd, duration, playing };
  });

  const rootRef = useRef<HTMLDivElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const areas = useRef(new Map<number, HTMLTextAreaElement>());
  const pending = useRef<{ id: number; caret: Caret; at: number } | null>(null);
  const fresh = useRef<number | null>(null); // только что добавленный субтитр: Esc убирает его совсем

  const placeCaret = (el: HTMLTextAreaElement, caret: Caret) => {
    el.focus();
    const len = el.value.length;
    if (caret === "all") el.setSelectionRange(0, len);
    else {
      const c = caret === "end" ? len : Math.min(caret, len);
      el.setSelectionRange(c, c);
    }
  };
  /** later — строки ещё нет (появится после изменения списка) */
  const focusRow = useCallback((id: number, caret: Caret, later = false) => {
    if (later) {
      pending.current = { id, caret, at: performance.now() };
      return;
    }
    const el = areas.current.get(id);
    if (el) placeCaret(el, caret);
  }, []);
  useEffect(() => {
    const r = pending.current;
    if (!r) return;
    pending.current = null;
    const el = areas.current.get(r.id);
    if (el && performance.now() - r.at < 1500) placeCaret(el, r.caret);
  }, [shown]);

  // Подсказка «нет места» / «заменено» сама уходит через пару секунд
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(""), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  const change = useCallback<Change>(
    (fn, tag) => {
      fresh.current = null;
      onChange(fn, tag);
    },
    [onChange],
  );
  /** Конец ролика — дальше субтитр не растёт и не сдвигается */
  const maxTime = useCallback(() => (latest.current.duration > 0 ? latest.current.duration : Infinity), []);

  const addAt = useCallback(
    (t: number) => {
      const { list: cur, rangeStart: a, rangeEnd: b } = latest.current;
      const slot = freeSlot(cur, t, { start: a, end: b });
      if (!slot) {
        setNotice(d.noRoom);
        return;
      }
      let id = -1;
      change((l) => {
        id = nextSegmentId(l);
        return insertSegment(l, manualSegment(id, d.newText, slot.start, slot.end));
      });
      if (id < 0) return;
      fresh.current = id;
      setNotice("");
      onSeek(slot.start + 0.01, true); // новый субтитр сразу виден в превью
      focusRow(id, "all", true); // текст-заглушка выделен — печать его заменит
    },
    [change, d, onSeek, focusRow],
  );

  const actions = useMemo<RowActions>(
    () => ({
      register: (id, el) => {
        if (el) areas.current.set(id, el);
        else areas.current.delete(id);
      },
      text: (id, text, tag) =>
        change(
          (l) => editAt(l, id, (p, i) => retextSegment(p, text, roomAround(p, l[i - 1], l[i + 1], maxTime())) ?? p),
          tag,
        ),
      restore: (snap, tag) => change((l) => editAt(l, snap.id, () => snap), tag),
      remove: (id, focus) => {
        const vis = latest.current.shown;
        const i = vis.findIndex((p) => p.id === id);
        const target = focus === "prev" ? (vis[i - 1] ?? vis[i + 1]) : (vis[i + 1] ?? vis[i - 1]);
        change((l) => editAt(l, id, () => null));
        if (!focus) return;
        if (target) focusRow(target.id, focus === "prev" ? "end" : 0);
        else addRef.current?.focus();
      },
      split: (id, at, focus) => {
        let nid = -1;
        change((l) =>
          editAt(l, id, (p) => {
            // Курсор не между словами (не ставили или в самом краю) — делим посередине
            const k = at >= 1 && at < p.words.length ? at : Math.round(p.words.length / 2);
            const parts = splitSegment(p, k, nextSegmentId(l));
            if (parts) nid = parts[1].id;
            return parts ?? p;
          }),
        );
        if (focus && nid >= 0) focusRow(nid, 0, true);
      },
      merge: (id, focus) => {
        let caret = -1;
        change((l) => {
          const i = l.findIndex((p) => p.id === id);
          const m = i >= 0 && i + 1 < l.length ? mergeSegments(l[i], l[i + 1]) : null;
          if (!m) return l;
          caret = segmentText(l[i]).length + 1; // курсор — на стыке
          return [...l.slice(0, i), m, ...l.slice(i + 2)];
        });
        if (focus && caret >= 0) focusRow(id, caret, true);
      },
      nudge: (id, edge, delta) =>
        change((l) => nudgeSegment(l, id, edge, delta, { min: 0, max: maxTime() }), `nudge:${id}:${edge}`),
      addAfter: (id) => {
        const p = latest.current.list.find((x) => x.id === id);
        if (p) addAt(p.end);
      },
      seek: (t) => onSeek(t),
      focused: (p) => {
        setFocusedId(p.id);
        // На паузе фраза, которую правят, — в превью: видно, как ляжет текст
        const { playing: on, rangeStart: a } = latest.current;
        const t = now();
        if (!on && (t < p.start || t >= p.end)) onSeek(Math.max(p.start, a) + 0.01);
      },
      blurred: (id) => setFocusedId((cur) => (cur === id ? null : cur)),
      move: (id, dir, caret) => {
        const vis = latest.current.shown;
        const target = vis[vis.findIndex((p) => p.id === id) + dir];
        if (!target) return false;
        focusRow(target.id, caret);
        return true;
      },
      cancelFresh: (id) => {
        if (fresh.current !== id) return false;
        fresh.current = null;
        onUndo(); // добавление — последний шаг истории: отмена убирает субтитр целиком
        addRef.current?.focus();
        return true;
      },
      wordsOk: (id) =>
        change((l) =>
          editAt(l, id, (p) => ({ ...p, words: p.words.map((w) => ((w.p ?? 1) < LOW ? { ...w, p: 1 } : w)) })),
        ),
    }),
    [change, maxTime, focusRow, addAt, onSeek, onUndo, now],
  );

  // Ctrl+Z вне полей ввода — отмена правок субтитров (в поле работает обычная отмена набора)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.code !== "KeyZ") return;
      const el = e.target;
      if (el instanceof Element && el.closest("input, textarea, select, [contenteditable='true']")) return;
      e.preventDefault();
      onUndo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onUndo]);

  // Во время воспроизведения список следует за фразой — если человек сейчас не печатает
  useEffect(() => {
    if (!playing || activeId == null) return;
    const root = rootRef.current;
    const box = root?.parentElement; // прокручиваемая панель редактора
    const row = areas.current.get(activeId)?.closest("li");
    if (!root || !box || !row || box.scrollHeight <= box.clientHeight + 1) return;
    if (document.activeElement?.matches("textarea, input")) return;
    const head = root.querySelector<HTMLElement>("[data-subs-head]")?.offsetHeight ?? 0;
    const b = box.getBoundingClientRect();
    const r = row.getBoundingClientRect();
    if (r.top < b.top + head || r.bottom > b.bottom) {
      box.scrollBy({ top: r.top - b.top - head - 8, behavior: reduced ? "auto" : "smooth" });
    }
  }, [activeId, playing, reduced]);

  function replaceAll() {
    if (!find) return;
    let count = 0;
    change((l) => {
      const r = replaceInSegments(l, find, repl, maxTime());
      count = r.count;
      return r.list;
    });
    setNotice(d.replaced(count));
    // Совпадений больше нет — показываем весь список с исправлениями, а не пустой фильтр
    if (count) setQuery("");
  }

  function closeFind() {
    setFindOpen(false);
    setQuery("");
  }

  return (
    <div ref={rootRef}>
      <div data-subs-head className="sticky top-0 z-10 border-b border-line bg-ink/95 px-3 py-2.5 backdrop-blur">
        <div className="flex items-center gap-1.5">
          <button
            ref={addRef}
            type="button"
            onClick={() => addAt(now())}
            title={d.addHint}
            className="flex h-9 min-w-0 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-signal/60 px-3 text-[13px] font-semibold transition-colors hover:bg-signal/10"
          >
            <Plus className="h-4 w-4 shrink-0 text-signal" aria-hidden="true" />
            <span className="truncate">{d.add}</span>
          </button>
          <IconButton
            label={d.find}
            size="lg"
            pressed={findOpen}
            onClick={() => (findOpen ? closeFind() : setFindOpen(true))}
          >
            <Search className="h-4 w-4" aria-hidden="true" />
          </IconButton>
          <IconButton label={d.undoHint} size="lg" disabled={!canUndo} onClick={onUndo}>
            <Undo2 className="h-4 w-4" aria-hidden="true" />
          </IconButton>
        </div>

        {findOpen && (
          <div className="mt-2 space-y-1.5">
            <div className="flex items-center gap-1.5">
              <label className="sr-only" htmlFor={`${uid}-find`}>
                {d.findLabel}
              </label>
              <input
                id={`${uid}-find`}
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === "Escape" && closeFind()}
                placeholder={d.findPlaceholder}
                autoComplete="off"
                className="h-8 min-w-0 flex-1 rounded-md border border-line-strong bg-raised px-2.5 text-[13px] outline-none placeholder:text-faint focus:border-dim"
              />
              <IconButton label={d.wholeWord} pressed={whole} onClick={() => setWhole((w) => !w)} size="md">
                <WholeWord className="h-4 w-4" aria-hidden="true" />
              </IconButton>
              <IconButton label={d.closeFind} onClick={closeFind} size="md">
                <X className="h-4 w-4" aria-hidden="true" />
              </IconButton>
            </div>
            <div className="flex items-center gap-1.5">
              <label className="sr-only" htmlFor={`${uid}-repl`}>
                {d.replaceLabel}
              </label>
              <input
                id={`${uid}-repl`}
                value={repl}
                onChange={(e) => setRepl(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") replaceAll();
                  if (e.key === "Escape") closeFind();
                }}
                placeholder={d.replacePlaceholder}
                autoComplete="off"
                className="h-8 min-w-0 flex-1 rounded-md border border-line-strong bg-raised px-2.5 text-[13px] outline-none placeholder:text-faint focus:border-dim"
              />
              <button
                type="button"
                onClick={replaceAll}
                disabled={!total}
                className="h-8 shrink-0 cursor-pointer rounded-md bg-raised px-2.5 text-[12px] font-medium transition-colors hover:bg-hover disabled:cursor-default disabled:opacity-40"
              >
                {d.replaceAll}
              </button>
            </div>
            {query.trim() && (
              <p className="font-mono text-[11px] text-faint" aria-live="polite">
                {d.matches(total)}
              </p>
            )}
          </div>
        )}

        {notice && (
          <p role="status" className="mt-2 text-[12px] leading-snug text-signal">
            {notice}
          </p>
        )}

        {edited && (
          <div className="mt-2 flex items-center gap-2 text-[11px] text-faint">
            <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span className="min-w-0 truncate">{d.edited}</span>
            <button
              type="button"
              onClick={onReset}
              title={d.resetHint}
              className="ml-auto inline-flex shrink-0 cursor-pointer items-center gap-1 rounded px-1 text-dim transition-colors hover:text-fg"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              {d.reset}
            </button>
          </div>
        )}
      </div>

      {shown.length > 0 ? (
        <ul aria-label={te.tabText}>
          {shown.map((p) => (
            <PhraseRow
              key={p.id}
              p={p}
              active={p.id === activeId}
              canMerge={mergeable.has(p.id)}
              removeFillers={removeFillers}
              act={actions}
              d={d}
              te={te}
            />
          ))}
        </ul>
      ) : find ? (
        <p className="px-4 py-6 text-sm text-dim">{d.noFound}</p>
      ) : (
        <div className="px-4 py-6 text-sm leading-relaxed text-dim">
          <p className="text-fg">{d.empty}</p>
          <p className="mt-1">{d.emptyHint}</p>
        </div>
      )}

      {shown.length > 0 && (
        <p className="hidden px-4 py-3 font-mono text-[10px] leading-relaxed text-faint pointer-fine:block">{d.keys}</p>
      )}
    </div>
  );
}

export default memo(PhraseList);

/* ——— Строка субтитра ——— */

let sessions = 0; // номер «захода» в поле: правки одного захода отменяются одним шагом

/** Индекс слова под курсором: перед каким словом делить фразу. Курсор внутри слова — по ближней половине */
function caretWord(el: HTMLTextAreaElement) {
  const v = el.value;
  const pos = el.selectionStart;
  const before = tokenize(v.slice(0, pos)).length;
  const mid = pos > 0 && pos < v.length && /\S/.test(v[pos - 1]) && /\S/.test(v[pos]);
  if (!mid) return before;
  const from = v.slice(0, pos).search(/\S+$/);
  const to = pos + (v.slice(pos).match(/^\S+/)?.[0].length ?? 0);
  return pos - from < (to - from) / 2 ? before - 1 : before;
}

/** Где в тексте фразы слово i (слова через пробел, как в segmentText) */
function wordRange(p: Phrase, i: number): [number, number] {
  let at = 0;
  for (let k = 0; k < i; k++) at += p.words[k].text.length + 1;
  return [at, at + p.words[i].text.length];
}

type RowProps = {
  p: Phrase;
  active: boolean;
  canMerge: boolean;
  removeFillers: boolean;
  act: RowActions;
  d: SubsDict;
  te: EditorDict;
};

const PhraseRow = memo(function PhraseRow({ p, active, canMerge, removeFillers, act, d, te }: RowProps) {
  const text = useMemo(() => segmentText(p), [p]);
  const area = useRef<HTMLTextAreaElement>(null);
  // Черновик, пока строка в фокусе: текст фразы пересобирается из слов, и без черновика
  // пробел в конце (перед следующим словом) съедался бы на каждом нажатии
  const [draft, setDraft] = useState<string | null>(null);
  const live = useRef<string | null>(null); // черновик без ожидания перерисовки
  const sent = useRef(""); // текст, уже отданный во фразу
  const snap = useRef<Phrase | null>(null); // фраза при входе в поле — для Esc
  const tag = useRef("");
  const skip = useRef(false); // уходим из поля сами (Esc, разделение) — без коммита
  const caret = useRef(-1); // слово под курсором — для кнопки «Разделить»
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    act.register(p.id, area.current);
    return () => act.register(p.id, null);
  }, [act, p.id]);

  /** final — уходим из поля: пустой субтитр удаляется. Пока печатают, пустое поле не трогаем */
  const commit = (final: boolean) => {
    clearTimeout(timer.current);
    const v = live.current;
    if (v == null) return;
    if (!v.trim()) {
      if (final) act.remove(p.id, null);
      return;
    }
    if (v === sent.current) return;
    sent.current = v;
    act.text(p.id, v, tag.current);
  };
  // Строку убрали, пока в ней печатали (сменили клип) — набранное не теряем
  const finish = useRef(commit);
  useEffect(() => {
    finish.current = commit;
  });
  useEffect(() => () => finish.current(false), []);

  function onKeyDown(e: ReactKeyboardEvent<HTMLTextAreaElement>) {
    const el = e.currentTarget;
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      commit(false);
      const at = caretWord(el);
      skip.current = true;
      el.blur();
      act.split(p.id, at, true);
      return;
    }
    if (e.key === "Enter" && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      if (!el.value.trim()) {
        skip.current = true;
        el.blur();
        act.remove(p.id, "next");
        return;
      }
      commit(false);
      if (!act.move(p.id, 1, "end")) el.blur();
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      clearTimeout(timer.current);
      skip.current = true;
      el.blur();
      // Только что добавленный субтитр — убираем совсем; иначе возвращаем текст, каким он был до входа в поле
      if (!act.cancelFresh(p.id) && snap.current && snap.current !== p) act.restore(snap.current, tag.current);
      return;
    }
    if (e.key === "Backspace" && !el.value) {
      e.preventDefault();
      skip.current = true;
      el.blur();
      act.remove(p.id, "prev");
      return;
    }
    const collapsed = el.selectionStart === el.selectionEnd;
    if (e.key === "ArrowUp" && collapsed && el.selectionStart === 0 && act.move(p.id, -1, "end")) e.preventDefault();
    if (e.key === "ArrowDown" && collapsed && el.selectionEnd === el.value.length && act.move(p.id, 1, 0)) e.preventDefault();
  }

  function selectWord(i: number) {
    const el = area.current;
    if (!el) return;
    el.focus();
    const [a, b] = wordRange(p, i);
    el.setSelectionRange(a, b);
  }

  const low = p.words.map((w, i) => [w, i] as const).filter(([w]) => (w.p ?? 1) < LOW && !w.filler);
  const fillers = removeFillers ? p.words.filter((w) => w.filler) : [];
  // На тач-экране кнопки видны всегда, мышью — при наведении или фокусе внутри строки
  const reveal =
    "transition-opacity pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 pointer-fine:group-focus-within:opacity-100";

  return (
    <li
      aria-current={active || undefined}
      className={`group relative border-b border-line px-4 pb-2.5 pt-2 transition-colors ${active ? "bg-panel" : "hover:bg-panel/40"}`}
    >
      {active && <span className="absolute inset-y-0 left-0 w-0.5 bg-signal" aria-hidden="true" />}
      <div className="flex flex-wrap items-center gap-x-0.5 gap-y-1">
        {(["start", "end"] as const).map((edge, k) => (
          // Левая стрелка начала висит в отступе строки: время стоит ровно над текстом, а не сдвинуто пустым местом
          <span key={edge} className={`flex items-center ${k === 0 ? "-ml-4 pointer-coarse:ml-0" : ""}`}>
            {k === 1 && (
              <span className="px-0.5 font-mono text-[11px] text-faint" aria-hidden="true">
                –
              </span>
            )}
            <TimeChip
              value={edge === "start" ? p.start : p.end}
              label={edge === "start" ? d.start : d.end}
              active={active}
              reveal={reveal}
              d={d}
              onNudge={(delta) => act.nudge(p.id, edge, delta)}
              onSeek={() => act.seek(edge === "start" ? p.start + 0.01 : Math.max(p.start, p.end - 0.5))}
            />
          </span>
        ))}
        <div className={`ml-auto flex items-center gap-0.5 ${reveal}`}>
          <IconButton label={d.addAfter} onClick={() => act.addAfter(p.id)}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          </IconButton>
          <IconButton
            label={d.split}
            disabled={p.words.length < 2}
            onClick={(e) => act.split(p.id, caret.current, wantsFocus(e))}
          >
            <Scissors className="h-3.5 w-3.5" aria-hidden="true" />
          </IconButton>
          <IconButton label={d.merge} disabled={!canMerge} onClick={(e) => act.merge(p.id, wantsFocus(e))}>
            <Combine className="h-3.5 w-3.5" aria-hidden="true" />
          </IconButton>
          <IconButton label={d.remove} danger onClick={(e) => act.remove(p.id, e.detail === 0 ? "next" : null)}>
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </IconButton>
        </div>
      </div>
      <label className="sr-only" htmlFor={`ph-${p.id}`}>
        {te.phraseText(formatTime(p.start))}
      </label>
      <textarea
        id={`ph-${p.id}`}
        ref={area}
        value={draft ?? text}
        rows={1}
        onFocus={() => {
          snap.current = p;
          tag.current = `text:${p.id}:${++sessions}`;
          live.current = text;
          sent.current = text;
          setDraft(text);
          act.focused(p);
        }}
        onChange={(e) => {
          live.current = e.target.value;
          setDraft(e.target.value);
          clearTimeout(timer.current);
          // Превью обновляется на паузе в наборе, а не на каждой букве
          timer.current = setTimeout(() => commit(false), 400);
        }}
        onSelect={(e) => {
          caret.current = caretWord(e.currentTarget);
        }}
        onBlur={(e) => {
          caret.current = caretWord(e.currentTarget);
          if (skip.current) skip.current = false;
          else commit(true);
          live.current = null;
          setDraft(null);
          act.blurred(p.id);
        }}
        onKeyDown={onKeyDown}
        className={`field-sizing-content -mx-1 mt-0.5 block w-[calc(100%+0.5rem)] resize-none rounded-[5px] bg-transparent px-1 text-[15px] leading-relaxed outline-none transition-colors focus:bg-raised focus:text-fg ${
          active ? "text-fg" : "text-dim"
        }`}
      />
      {low.length > 0 && (
        <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-signal/80">
          <span>{te.checkWords}</span>
          {low.map(([w, i]) => (
            <button
              key={i}
              type="button"
              onClick={() => selectWord(i)}
              aria-label={d.selectWord(w.text)}
              className="cursor-pointer rounded-sm underline decoration-dotted underline-offset-2 transition-colors hover:text-signal"
            >
              {w.text}
            </button>
          ))}
          <button
            type="button"
            onClick={() => act.wordsOk(p.id)}
            title={d.wordsOkHint}
            className="inline-flex cursor-pointer items-center gap-0.5 rounded px-1 text-faint transition-colors hover:bg-raised hover:text-fg"
          >
            <Check className="h-3 w-3" aria-hidden="true" />
            {d.wordsOk}
          </button>
        </p>
      )}
      {fillers.length > 0 && (
        <p className="mt-0.5 text-[11px] text-faint">
          {te.willCut}{" "}
          {fillers.map((w, i) => (
            <s key={i} className="mr-1 decoration-rec">
              {w.text}
            </s>
          ))}
        </p>
      )}
    </li>
  );
});

/** Время начала или конца: клик — перейти, стрелки — сдвиг на 0,1 с (с Shift — на 0,5 с), ‹ › — то же мышью */
function TimeChip({
  value,
  label,
  active,
  reveal,
  d,
  onNudge,
  onSeek,
}: {
  value: number;
  label: string;
  active: boolean;
  reveal: string;
  d: SubsDict;
  onNudge: (delta: number) => void;
  onSeek: () => void;
}) {
  const step = "flex h-5 w-4 cursor-pointer items-center justify-center rounded text-faint hover:bg-raised hover:text-fg pointer-coarse:h-7 pointer-coarse:w-6";
  return (
    <span className="flex items-center">
      {/* Стрелки — для мыши и пальца; с клавиатуры то же делают стрелки на самом времени */}
      <button type="button" tabIndex={-1} aria-label={d.earlier(label)} title={d.earlier(label)} onClick={() => onNudge(-0.1)} className={`${step} ${reveal}`}>
        <ChevronLeft className="h-3 w-3" aria-hidden="true" />
      </button>
      <span
        role="spinbutton"
        tabIndex={0}
        aria-label={label}
        aria-valuenow={Math.round(value * 10) / 10}
        aria-valuetext={formatTime(value, true)}
        aria-valuemin={0}
        title={d.timeHint}
        onClick={onSeek}
        onKeyDown={(e) => {
          const big = e.shiftKey ? 0.5 : 0.1;
          const delta =
            e.key === "ArrowUp" || e.key === "ArrowRight"
              ? big
              : e.key === "ArrowDown" || e.key === "ArrowLeft"
                ? -big
                : e.key === "PageUp"
                  ? 0.5
                  : e.key === "PageDown"
                    ? -0.5
                    : 0;
          if (delta) {
            e.preventDefault();
            onNudge(delta);
          } else if (e.key === "Enter") {
            e.preventDefault();
            onSeek();
          }
        }}
        className={`cursor-pointer select-none rounded px-0.5 font-mono text-[11px] tabular-nums transition-colors hover:text-signal ${
          active ? "text-fg" : "text-faint"
        }`}
      >
        {formatTime(value, true)}
      </span>
      <button type="button" tabIndex={-1} aria-label={d.later(label)} title={d.later(label)} onClick={() => onNudge(0.1)} className={`${step} ${reveal}`}>
        <ChevronRight className="h-3 w-3" aria-hidden="true" />
      </button>
    </span>
  );
}

function IconButton({
  label,
  onClick,
  disabled,
  pressed,
  danger,
  size = "sm",
  children,
}: {
  label: string;
  onClick: (e: ReactMouseEvent<HTMLButtonElement>) => void;
  disabled?: boolean;
  pressed?: boolean;
  danger?: boolean;
  size?: "sm" | "md" | "lg";
  children: ReactNode;
}) {
  const box =
    size === "lg"
      ? "h-9 w-9 rounded-lg border border-line-strong"
      : size === "md"
        ? "h-8 w-8 rounded-md"
        : "h-6 w-6 rounded-md pointer-coarse:h-8 pointer-coarse:w-8";
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={`flex shrink-0 cursor-pointer items-center justify-center transition-colors hover:bg-raised disabled:cursor-default disabled:opacity-35 disabled:hover:bg-transparent ${box} ${
        pressed ? "bg-raised text-fg" : danger ? "text-faint hover:text-rec" : "text-faint hover:text-fg"
      }`}
    >
      {children}
    </button>
  );
}
