import type React from "react";

/**
 * Слово субтитра. manual — его вписал человек (свой субтитр или правка текста): движок считает такое слово речью,
 * поэтому его место не вырезается как пауза, и никогда не принимает его за слово-паразит.
 */
export type Word = { text: string; start: number; end: number; filler?: boolean; key?: boolean; p?: number; manual?: boolean };
export type Segment = { id: number; start: number; end: number; words: Word[] };

export const CAPTION_STYLES = [
  { id: "beat", name: "Бит" },
  { id: "box", name: "Плашка" },
  { id: "outline", name: "Контур" },
  { id: "karaoke", name: "Караоке" },
  { id: "minimal", name: "Минимал" },
  { id: "neon", name: "Неон" },
  { id: "comic", name: "Комикс" },
  { id: "typewriter", name: "Стикеры" },
  { id: "marker", name: "Маркер" },
  { id: "podcast", name: "Подкаст" },
  { id: "glass", name: "Стекло" },
  { id: "retro", name: "Ретро" },
  { id: "pop", name: "Одно слово" },
  { id: "mrbeast", name: "Жирный" },
  { id: "gradient", name: "Градиент" },
  // Вторая часть: вид — в caption-styles-extra.css, в движке — те же id в STYLES
  { id: "highlight", name: "Хайлайт" },
  { id: "extrude", name: "Объём" },
  { id: "glitch", name: "Глитч" },
  { id: "news", name: "Новости" },
  { id: "sketch", name: "Скетч" },
  { id: "terminal", name: "Терминал" },
  // Стиль монтажа «Кино» ставит его сам; выбрать можно и отдельно
  { id: "cinema", name: "Кино" },
] as const;

export type CaptionStyleId = (typeof CAPTION_STYLES)[number]["id"];

/** Делит фразу на слова и равномерно раскладывает их по времени сегмента. */
export function buildSegment(id: number, text: string, start: number, end: number): Segment {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  const step = tokens.length ? (end - start) / tokens.length : 0;
  return {
    id,
    start,
    end,
    words: tokens.map((t, i) => ({
      text: t,
      start: start + i * step,
      end: start + (i + 1) * step,
    })),
  };
}

export function segmentText(s: Segment) {
  return s.words.map((w) => w.text).join(" ");
}

/* ——— Правка субтитров: текст, разделение, склейка, сдвиг ——— */

/** Лимиты движка (RenderRequest): во фразе до 80 слов, в слове до 100 знаков — больше рендер отклонит */
export const MAX_PHRASE_WORDS = 80;
const MAX_WORD_CHARS = 100;
/** Короче слово не успеет мелькнуть в подсветке караоке */
const MIN_WORD = 0.12;
/** Вписанное между словами слово дольше не звучит: иначе оно «съело» бы паузу, которую монтаж вырезает */
const MAX_INSERTED = 0.45;
/** Сколько звучит слово, дописанное в начало или конец фразы (обычная речь — 3 слова в секунду) */
const NEW_WORD = 0.32;
/** Самая короткая фраза после сдвига границ */
const MIN_PHRASE = 0.2;

const r3 = (t: number) => Math.round(t * 1000) / 1000;
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

/** Текст → слова субтитра (как их увидит движок) */
export function tokenize(text: string) {
  return text
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, MAX_PHRASE_WORDS)
    .map((t) => t.slice(0, MAX_WORD_CHARS));
}

/** Слово для сравнения: без регистра, знаков и «ё» — «Привет,» и «привет» одно и то же сказанное слово */
export function normWord(t: string) {
  const n = t.toLowerCase().replace(/ё/g, "е").replace(/[^\p{L}\p{N}]+/gu, "");
  return n || t; // «—», «…» и эмодзи сравниваем как есть
}

/** Слова на отрезке [a, b]: длинное слово звучит дольше (как в переводе у движка) */
function spread(tokens: string[], a: number, b: number, extra: Partial<Word> = {}): Word[] {
  if (b - a < tokens.length * 0.05) b = a + tokens.length * MIN_WORD; // у отрезка нет длины — даём словам минимум
  const weights = tokens.map((t) => t.length + 2);
  const total = weights.reduce((x, y) => x + y, 0);
  let acc = 0;
  return tokens.map((text, i) => {
    const s = a + ((b - a) * acc) / total;
    acc += weights[i];
    return { text, start: r3(s), end: r3(a + ((b - a) * acc) / total), ...extra };
  });
}

/**
 * Новый текст фразы → слова со временем. Человек обычно правит пару слов, а не всю фразу, поэтому
 * сопоставляем новые слова со старыми (наибольшая общая подпоследовательность по normWord):
 * - совпавшее слово сохраняет время и пометки (паразит, ключевое, уверенность) — караоке и монтаж не сдвигаются;
 * - замена (старые слова убраны, новые вписаны на их место) встаёт ровно на время убранных слов;
 * - вписанное слово встаёт в промежуток между соседями, а если места нет — берёт до половины их времени;
 * - дописанное в начало или конец фразы занимает тишину рядом с ней (room — свободное место до соседних фраз);
 * - убранные слова исчезают;
 * - не совпало ничего — слова заново раскладываются по всей длине фразы.
 * Вписанные человеком слова — manual: движок считает их речью и не режет как паразиты.
 * Пустой текст → []. Чистая функция: старые слова не меняются.
 */
export function alignWords(
  old: Word[],
  text: string,
  span?: { start: number; end: number },
  room?: { start: number; end: number },
): Word[] {
  const tokens = tokenize(text);
  if (!tokens.length) return [];
  const s0 = span?.start ?? old[0]?.start ?? 0;
  const s1 = Math.max(span?.end ?? old[old.length - 1]?.end ?? s0, s0);
  const a = old.map((w) => normWord(w.text));
  const b = tokens.map(normWord);
  const n = a.length;
  const m = b.length;
  // dp[i][j] — общая подпоследовательность хвостов a[i:] и b[j:]
  const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  if (!dp[0][0]) return spread(tokens, s0, s1, { manual: true });

  const out: Word[] = [];
  let ins: string[] = [];
  let del: Word[] = [];
  /** Вставки и замены перед якорем right (null — конец фразы); возвращает, где теперь начинается right */
  const flush = (right: Word | null): number | null => {
    let rightStart = right ? right.start : null;
    if (ins.length) {
      const k = ins.length;
      if (del.length === k) {
        // Слово в слово: вписанное встаёт на время того, что заменило
        del.forEach((d, i) => out.push({ text: ins[i], start: d.start, end: d.end, manual: true }));
      } else if (del.length) {
        out.push(...spread(ins, del[0].start, del[del.length - 1].end, { manual: true }));
      } else {
        const left = out[out.length - 1] ?? null;
        let x = left ? left.end : s0;
        let y = right ? right.start : s1;
        // Дописали в конец (в начало) — фраза растёт в тишину после (перед) ней, а не сжимает последнее слово
        if (!right && room) y = Math.max(y, Math.min(room.end, x + k * NEW_WORD));
        if (!left && room) x = Math.min(x, Math.max(room.start, y - k * NEW_WORD));
        // Промежуток длиннее нужного: слово сказано рядом с соседом, а не посреди паузы
        const cap = k * MAX_INSERTED;
        if (y - x > cap) {
          if (left && right) [x, y] = [(x + y - cap) / 2, (x + y + cap) / 2];
          else if (left) y = x + cap;
          else x = y - cap;
        }
        const lack = k * MIN_WORD - (y - x);
        if (lack > 0) {
          // Места нет: забираем у соседей, но не больше половины их длины
          const takeL = left ? Math.min(right ? lack / 2 : lack, (left.end - left.start) / 2) : 0;
          const takeR = right ? Math.min(lack - takeL, (right.end - right.start) / 2) : 0;
          x -= takeL;
          y += takeR;
          if (left) out[out.length - 1] = { ...left, end: r3(x) }; // копия: старые слова не трогаем
          if (right) rightStart = r3(y);
        }
        out.push(...spread(ins, x, y, { manual: true }));
      }
    }
    ins = [];
    del = [];
    return rightStart;
  };

  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      const w = old[i];
      const start = flush(w) ?? w.start;
      // Нетронутое слово — тот же объект: меньше работы мемоизации и сравнения
      out.push(start === w.start && tokens[j] === w.text ? w : { ...w, text: tokens[j], start });
      i++;
      j++;
    } else if (j < m && (i >= n || dp[i][j + 1] >= dp[i + 1][j])) ins.push(tokens[j++]);
    else del.push(old[i++]);
  }
  flush(null);
  return out;
}

type Line = Segment & { emoji?: string | null };

/**
 * Фраза с новым текстом (слова — через alignWords). Тот же текст — та же фраза; пустой — null.
 * room — свободное время вокруг фразы (до соседних): туда растут слова, дописанные в начало или конец
 */
export function retextSegment<T extends Line>(p: T, text: string, room?: { start: number; end: number }): T | null {
  if (tokenize(text).join(" ") === segmentText(p)) return p;
  const words = alignWords(p.words, text, { start: p.start, end: p.end }, room);
  if (!words.length) return null;
  return { ...p, words, start: words[0].start, end: words[words.length - 1].end };
}

/** Свободное время вокруг фразы: от конца предыдущей до начала следующей (с зазором), в пределах ролика */
export function roomAround(p: Segment, prev: Segment | undefined, next: Segment | undefined, max = Infinity) {
  const GAP = 0.04;
  return {
    start: Math.min(p.start, prev ? prev.end + GAP : 0),
    end: Math.max(p.end, next ? next.start - GAP : max),
  };
}

/** Фраза делится перед словом at: время — по границе слов. Эмодзи остаётся первой половине */
export function splitSegment<T extends Line>(p: T, at: number, id: number): [T, T] | null {
  if (at < 1 || at >= p.words.length) return null;
  const a = p.words.slice(0, at);
  const b = p.words.slice(at);
  return [
    { ...p, words: a, start: a[0].start, end: a[a.length - 1].end },
    { ...p, id, words: b, start: b[0].start, end: b[b.length - 1].end, emoji: null },
  ];
}

/** Две фразы — одна: слова подряд, время от начала первой до конца второй */
export function mergeSegments<T extends Line>(a: T, b: T): T | null {
  if (a.words.length + b.words.length > MAX_PHRASE_WORDS) return null;
  const words = [...a.words, ...b.words];
  return { ...a, words, start: words[0].start, end: words[words.length - 1].end, emoji: a.emoji ?? b.emoji };
}

/**
 * Сдвиг начала или конца фразы на delta секунд — не заходя на соседние фразы и за края ролика.
 * Слова растягиваются или сжимаются вместе с фразой, сохраняя ритм. Список отсортирован по времени.
 */
export function nudgeSegment<T extends Line>(
  list: T[],
  id: number,
  edge: "start" | "end",
  delta: number,
  bounds: { min: number; max: number },
): T[] {
  const i = list.findIndex((p) => p.id === id);
  if (i < 0) return list;
  const p = list[i];
  const prev = list[i - 1];
  const next = list[i + 1];
  let s = p.start;
  let e = p.end;
  // Граница двигается только туда, куда просили: если соседи уже перекрываются (так бывает у перевода)
  // или фраза короче минимума, она просто стоит на месте
  if (edge === "start") {
    const lo = prev ? Math.max(bounds.min, prev.end) : bounds.min;
    s = delta < 0 ? Math.max(p.start + delta, Math.min(lo, p.start)) : Math.min(p.start + delta, Math.max(p.start, p.end - MIN_PHRASE));
  } else {
    const hi = next ? Math.min(bounds.max, next.start) : bounds.max;
    e = delta > 0 ? Math.min(p.end + delta, Math.max(hi, p.end)) : Math.max(p.end + delta, Math.min(p.end, p.start + MIN_PHRASE));
  }
  s = r3(s);
  e = r3(e);
  if (Math.abs(s - p.start) < 1e-6 && Math.abs(e - p.end) < 1e-6) return list;
  const k = p.end > p.start ? (e - s) / (p.end - p.start) : 1;
  const at = (t: number) => r3(s + (t - p.start) * k);
  const words = p.words.map((w) => ({ ...w, start: at(w.start), end: at(w.end) }));
  words[0].start = s;
  words[words.length - 1].end = e;
  const next2 = list.slice();
  next2[i] = { ...p, start: s, end: e, words };
  return next2;
}

/**
 * Свободное место для нового субтитра около времени t внутри фрагмента range: сразу после фразы, на которой
 * стоит плейхед, не наезжая на следующую. Нет места рядом — ближайший промежуток дальше, потом раньше.
 * null — свободных промежутков хотя бы minLen нет.
 */
export function freeSlot(
  list: Segment[],
  t: number,
  range: { start: number; end: number },
  want = 1.8,
  minLen = 0.5,
): { start: number; end: number } | null {
  const GAP = 0.04; // чтобы новый субтитр не слипался с соседним
  const { start: lo, end: hi } = range;
  if (hi - lo < minLen) return null;
  const inside = list.find((p) => p.start <= t && t < p.end);
  let at = inside ? inside.end : clamp(t, lo, hi);
  at = clamp(at, lo, hi);
  const gaps: [number, number][] = [];
  let cur = lo;
  for (const p of list) {
    if (p.end <= lo) continue;
    if (p.start >= hi) break;
    if (p.start > cur) gaps.push([cur, p.start]);
    cur = Math.max(cur, p.end);
  }
  if (cur < hi) gaps.push([cur, hi]);
  const edges = (g0: number, g1: number) => [g0 > lo ? g0 + GAP : g0, g1 < hi ? g1 - GAP : g1];
  for (const [g0, g1] of gaps) {
    const [x0, y] = edges(g0, g1);
    const x = Math.max(x0, at);
    if (y - x >= minLen) return { start: r3(x), end: r3(Math.min(y, x + want)) };
  }
  for (const [g0, g1] of [...gaps].reverse()) {
    const [x, y0] = edges(g0, g1);
    const y = Math.min(y0, at);
    if (y - x >= minLen) return { start: r3(Math.max(x, y - want)), end: r3(y) };
  }
  return null;
}

/** Свой субтитр: слова вписал человек */
export function manualSegment(id: number, text: string, start: number, end: number): Segment {
  const words = spread(tokenize(text), start, end, { manual: true });
  return { id, start: words[0]?.start ?? start, end: words[words.length - 1]?.end ?? end, words };
}

/** Вставка с сохранением порядка по времени */
export function insertSegment<T extends Segment>(list: T[], seg: T): T[] {
  const i = list.findIndex((p) => p.start > seg.start);
  return i < 0 ? [...list, seg] : [...list.slice(0, i), seg, ...list.slice(i)];
}

/** Следующий свободный номер фразы */
export const nextSegmentId = (list: Segment[]) => list.reduce((mx, p) => Math.max(mx, p.id), -1) + 1;

/** Поиск по субтитрам: без регистра; whole — только слово целиком («он» не найдётся в «тонна») */
export function findRegExp(query: string, whole: boolean, global = false) {
  const q = query.trim();
  if (!q) return null;
  const esc = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(whole ? `(?<![\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])` : esc, global ? "giu" : "iu");
}

/** Заменить везде: сколько замен и новый список (фразы без слов исчезают; время слов — через alignWords) */
export function replaceInSegments<T extends Line>(
  list: T[],
  find: RegExp,
  repl: string,
  max = Infinity,
): { list: T[]; count: number } {
  const re = new RegExp(find.source, find.flags.includes("g") ? find.flags : find.flags + "g");
  let count = 0;
  const out: T[] = [];
  for (const [i, p] of list.entries()) {
    const text = segmentText(p);
    let hits = 0;
    const next = text.replace(re, () => {
      hits++;
      return repl;
    });
    if (!hits) {
      out.push(p);
      continue;
    }
    count += hits;
    // Сосед слева — уже исправленный: две фразы не дорастут друг до друга в одной паузе
    const q = retextSegment(p, next, roomAround(p, out[out.length - 1], list[i + 1], max));
    if (q) out.push(q);
  }
  return { list: count ? out : list, count };
}

/** Короткий отпечаток расшифровки: сохранённые правки подходят, только если движок отдал ту же расшифровку */
export function segmentsSignature(list: Segment[]) {
  let h = 5381;
  for (const p of list) {
    const s = `${p.id}|${p.start.toFixed(2)}|${p.end.toFixed(2)}|${segmentText(p)}\n`;
    for (let i = 0; i < s.length; i++) h = (Math.imul(h, 33) + s.charCodeAt(i)) | 0;
  }
  return `${list.length}.${(h >>> 0).toString(36)}`;
}

/** Демо-расшифровка, пока бэкенд с Whisper не подключён. */
export const DEMO_LINES = [
  "Главная ошибка новичков в контенте",
  "они снимают длинные видео",
  "и никто их не досматривает",
  "а короткий клип с субтитрами",
  "досматривают гораздо чаще",
  "поэтому режьте эфиры на рилсы",
  "и выкладывайте каждый день",
];

export function demoSegments(duration: number): Segment[] {
  const len = Math.max(duration / DEMO_LINES.length, 1.5);
  return DEMO_LINES.map((line, i) => buildSegment(i, line, i * len, (i + 1) * len));
}

export function formatTime(t: number, withTenths = false) {
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  const base = `${m}:${s.toString().padStart(2, "0")}`;
  return withTenths ? `${base}.${Math.floor((t % 1) * 10)}` : base;
}

/** Класс слова в субтитре относительно текущего индекса. */
export function wordState(i: number, active: number) {
  if (i === active) return "cap-w on";
  if (i < active) return "cap-w past";
  return "cap-w";
}

/** Палитра акцентов: подсветка слова, плашка, маркер, свечение. null — цвет стиля по умолчанию. */
export const ACCENTS: { name: string; value: string | null }[] = [
  { name: "Как в стиле", value: null },
  { name: "Жёлтый", value: "#FFD60A" },
  { name: "Лайм", value: "#B6FF3B" },
  { name: "Бирюзовый", value: "#22E5FF" },
  { name: "Розовый", value: "#FF3DCF" },
  { name: "Оранжевый", value: "#FF7A1A" },
  { name: "Красный", value: "#FF3B30" },
  { name: "Фиолетовый", value: "#9B6BFF" },
  { name: "Белый", value: "#FFFFFF" },
];

export const TEXT_COLORS: { name: string; value: string | null }[] = [
  { name: "Белый", value: null },
  { name: "Кремовый", value: "#FFF3D6" },
  { name: "Жёлтый", value: "#FFE14D" },
  { name: "Мятный", value: "#C8FFE9" },
];

function hexRgb(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Тёмный или светлый текст поверх акцента — та же формула, что в движке. */
export function inkFor(hex: string) {
  const [r, g, b] = hexRgb(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 150 ? "#111111" : "#FFFFFF";
}

/** CSS-переменные для блока субтитров. */
export function captionVars(accent: string | null, text: string | null): React.CSSProperties {
  const vars: Record<string, string> = {};
  if (accent) {
    vars["--cap-accent"] = accent;
    vars["--cap-ink"] = inkFor(accent);
    vars["--cap-glow2"] = `color-mix(in srgb, ${accent} 65%, #fff)`;
  }
  if (text) vars["--cap-text"] = text;
  return vars as React.CSSProperties;
}
