import type { EditPlan } from "./engine";

/**
 * Стиль монтажа «Кино»: тёмный цвет с виньеткой, хук-заголовок крупным узким капсом (последнее слово золотое),
 * крупные суммы золотом, чёрно-белая цитата курсивом, затемнение в начале и в конце, своя музыка «Кино».
 * Выбор цитаты и сумм — та же логика, что cinema_quote / cinema_callouts в render.py: превью = готовое видео.
 */
export const CINEMA_MUSIC = "cinema";
export const CINEMA_STYLE = "cinema";

/** Цвет — как CINEMA_GRADE в движке (eq + colorbalance), насколько его можно повторить CSS-фильтром */
export const CINEMA_FILTER = "contrast(1.12) brightness(0.93) saturate(0.74) sepia(0.1)";
export const CINEMA_FADE_IN = 0.35;
export const CINEMA_FADE_OUT = 0.7;
/** Крупная сумма на экране 1.5 с и появляется на 0.05 с раньше слова */
export const CALLOUT_LEN = 1.5;
export const CALLOUT_LEAD = 0.05;
const CALLOUT_GAP = 3.5;
const CALLOUT_MAX = 3;

type Range = { start: number; end: number };

/** Чёрно-белая цитата клипа [start, end] (время исходника) — или null, если сильной фразы нет */
export function cinemaQuote(plan: EditPlan | null | undefined, start: number, end: number, cuts: Range[]): Range | null {
  let best: { start: number; end: number; score: number } | null = null;
  const lo = start + Math.max(3.5, (end - start) * 0.3);
  for (const q of plan?.quotes ?? []) {
    // Цитата может быть и последней фразой клипа — клип уходит в темноту на чёрно-белом кадре
    if (q.start < lo || q.end > end + 0.05 || cuts.some((c) => c.start < q.end && q.start < c.end)) continue;
    if (!best || q.score > best.score || (q.score === best.score && q.start > best.start)) best = q;
  }
  // Окно чёрно-белого: чуть раньше фразы и на 0.35 с дольше — мысль «повисает»
  return best && best.score >= 1.7 ? { start: best.start - 0.1, end: best.end + 0.35 } : null;
}

/** Крупные суммы клипа: акценты с подписью — не в хуке, не чаще раза в 3.5 с, до трёх.
 *  clipTime — время исходника → время клипа без пауз (хук стоит первые 3.2 с готового клипа) */
export function cinemaCallouts(
  plan: EditPlan | null | undefined,
  start: number,
  end: number,
  cuts: Range[],
  hook: boolean,
  clipTime: (t: number) => number = (t) => t - start,
): { at: number; label: string }[] {
  const out: { at: number; label: string }[] = [];
  let last = -99;
  const accents = [...(plan?.accents ?? [])].sort((a, b) => (a.at ?? a.start) - (b.at ?? b.start));
  for (const a of accents) {
    if (!a.label || a.at == null) continue;
    if (a.at < start || clipTime(a.at) < (hook ? 3.2 : 0.8) || a.at > end - 1.2 || cuts.some((c) => c.start <= a.at! && a.at! <= c.end))
      continue;
    if (a.at - last < CALLOUT_GAP) continue;
    out.push({ at: a.at, label: a.label });
    last = a.at;
    if (out.length === CALLOUT_MAX) break;
  }
  return out;
}

/** Где по высоте крупная сумма (доля кадра): под лицом и над субтитрами — как callout_center в движке */
export function calloutCenter(faceY: number | null, captionY: number) {
  const y = faceY == null ? 0.5 : faceY + 0.2;
  return Math.min(Math.max(y, 0.45), captionY / 100 - 0.15);
}

/** Подпись суммы на языке субтитров (перевод: «1,5 МЛН ₽» → «1.5M ₽» и обратно) — как localize_label в движке */
export function localizeLabel(label: string, ru: boolean) {
  const hasRu = /[А-ЯЁ]/.test(label) || /\d \d{3}/.test(label) || /\d,\d(?!\d{2})/.test(label);
  if (ru === hasRu || !/\d/.test(label)) return label;
  if (ru)
    return label
      .replace(/(\d),(\d{3})/g, "$1 $2")
      .replace(/(\d)\.(\d)/g, "$1,$2")
      .replace(/B/g, " МЛРД")
      .replace(/M/g, " МЛН");
  return label
    .replace(/(\d) (\d{3})/g, "$1,$2")
    .replace(/(\d),(\d)(?!\d{2})/g, "$1.$2")
    .replace(/ МЛРД/g, "B")
    .replace(/ МЛН/g, "M");
}

/** Кадр «выскакивания» суммы через t секунд после появления: масштаб и прозрачность — как кадры
 *  render_callout_frames в движке (по времени клипа, а не часам: на паузе и при ускорении — тот же кадр, что в видео) */
export function calloutFrame(t: number) {
  if (t < 0.24) {
    const p = t / 0.24;
    const scale = p < 0.7 ? 0.55 + 0.53 * Math.sin(((p / 0.7) * Math.PI) / 2) : 1.08 - (0.08 * (p - 0.7)) / 0.3;
    return { scale, opacity: Math.min(1, t / 0.1) };
  }
  if (t > 1.2) {
    const p = Math.min((t - 1.2) / 0.3, 1);
    return { scale: 1 + 0.012 * 0.96 + 0.04 * p, opacity: 1 - p };
  }
  return { scale: 1 + 0.012 * (t - 0.24), opacity: 1 };
}

/** Золотые слова хука: последнее и слова с цифрами — как gold_word в движке */
export const goldWord = (word: string, i: number, n: number) => i === n - 1 || /\d/.test(word);

/* ——— «Кино», часть 2: вставки B-roll и стоп-кадр на цитате — та же логика, что broll.py в движке ——— */

/** Вставка на экране, с (время клипа); начинается чуть раньше слова; между вставками — не меньше BROLL_GAP */
export const BROLL_LEN = 1.6;
const BROLL_LEAD = 0.1;
const BROLL_GAP = 6.0;
export const BROLL_FADE_IN = 0.12;
export const BROLL_FADE_OUT = 0.18;

/** Темы: по началу слова (stems) или целиком (words); слово берёт первую подходящую. Короткие и частые слова
 *  («час» — «часто», «иде» — «идёт») — только целиком. Список — как THEMES в broll.py */
const THEMES: [string, string[], string[]][] = [
  [
    "money",
    ["деньг", "денег", "денеж", "рубл", "доллар", "миллион", "миллиард", "зарплат", "заработ", "доход", "прибыл", "богат", "бабк", "капитал", "инвест", "money", "cash", "dollar", "million", "billion", "salar", "income", "profit", "wealth", "invest"],
    ["евро", "rich"],
  ],
  [
    "time",
    ["времен", "время", "минут", "секунд", "ежедневн", "десятилет", "дедлайн", "time", "hour", "minute", "deadline", "decade", "year", "clock"],
    ["час", "часа", "часов", "часы", "год", "года", "годы", "годами", "лет"],
  ],
  [
    "growth",
    ["рост", "расти", "растет", "растут", "вырос", "выраст", "развива", "развити", "успех", "успеш", "мечт", "будущ", "вершин", "побед", "достиг", "growth", "grow", "success", "dream", "future", "goal", "summit", "achiev"],
    ["win", "wins"],
  ],
  [
    "work",
    ["бизнес", "компани", "офис", "клиент", "карьер", "предприним", "стартап", "город", "business", "compan", "office", "client", "career", "startup"],
    ["работа", "работу", "работе", "работы", "работой", "city", "work", "job", "jobs"],
  ],
  [
    "audience",
    ["аудитор", "подписчик", "зрител", "популярн", "известн", "блог", "публик", "толп", "audience", "follower", "subscriber", "viewer", "famous", "crowd"],
    ["fans"],
  ],
  [
    "idea",
    ["мысл", "задума", "осознал", "осознан", "решени", "решил", "понял", "idea", "thought", "realiz", "decision", "decid"],
    ["идея", "идеи", "идею", "идей", "идеей", "идеями"],
  ],
];

/** Тема слова субтитров или null. Регистр, «ё» и знаки препинания не важны */
export function themeOf(text: string): string | null {
  const w = text.toLowerCase().replace(/ё/g, "е").replace(/[^a-zа-я0-9]/g, "");
  if (w.length < 3) return null;
  for (const [name, stems, words] of THEMES) if (words.includes(w) || stems.some((s) => w.startsWith(s))) return name;
  return null;
}

/** Вставки клипа: тема и время клипа (без тизера и ускорения), когда вставка появляется. Слова — как у движка:
 *  внутри клипа, не вырезанные, без паразитов, если их режут. Не в хуке, не у края клипа, не на цитате и не на сумме,
 *  не чаще раза в BROLL_GAP с, каждая тема один раз; в коротком клипе одна, в длинном до трёх */
export function cinemaBrolls(
  phrases: { words: { text: string; start: number; end: number; filler?: boolean; manual?: boolean }[] }[],
  start: number,
  end: number,
  cuts: Range[],
  removeFillers: boolean,
  hook: boolean,
  quote: Range | null,
  callouts: { at: number }[],
  clipTime: (t: number) => number,
  total: number,
  ru: boolean,
): { theme: string; at: number }[] {
  // Окно цитаты от cinemaQuote уже шире фразы (−0.1 / +0.35) — движок считает от самой фразы
  const busy: [number, number][] = [];
  if (quote) busy.push([clipTime(quote.start + 0.1) - 0.6, clipTime(quote.end - 0.35) + 0.7]);
  for (const c of callouts) busy.push([clipTime(c.at) - 0.3, clipTime(c.at) + 1.6]);
  const lo = hook ? 3.4 : 1.0;
  const max = total < 20 ? 1 : total < 45 ? 2 : 3;
  const out: { theme: string; at: number }[] = [];
  const used = new Set<string>();
  let last = -99;
  for (const ph of phrases) {
    const words = ph.words.filter(
      (w) =>
        w.end > start &&
        w.start < end &&
        !(removeFillers && w.filler && !w.manual) &&
        !cuts.some((c) => c.start <= w.start && w.end <= c.end),
    );
    for (const w of words) {
      const th = themeOf(w.text);
      if (!th || used.has(th)) continue;
      const s = w.start;
      if (s < start || s > end || cuts.some((c) => c.start <= s && s <= c.end)) continue;
      const at = clipTime(s) - BROLL_LEAD;
      if (at < lo || at + BROLL_LEN > total - 0.6 || at - last < BROLL_GAP) continue;
      if (busy.some(([a, b]) => at < b && a < at + BROLL_LEN)) continue;
      out.push({ theme: th === "money" && ru ? "money_rub" : th, at: Math.round(at * 1000) / 1000 });
      used.add(th);
      last = at;
      if (out.length >= max) return out;
    }
  }
  return out;
}

/** Настоящее видео для вставки (Pexels или Pixabay, /api/stock): номер, файл для движка, лёгкий файл для превью,
 *  автор и сток — для подписи в редакторе */
export type StockClip = {
  id: number;
  url: string;
  preview?: string;
  width: number;
  height: number;
  page: string;
  user: string;
  source?: "pexels" | "pixabay";
};
/** Темы вставок без языка (money_rub — те же монеты): по ним ищем стоковые видео */
export const STOCK_THEMES = ["money", "time", "growth", "work", "audience", "idea"] as const;
export const stockTheme = (theme: string) => theme.replace(/_rub$/, "");

/** Какой ролик из найденных взять для проекта: всегда один и тот же для этого видео и темы, у разных — разные */
export function stockPick<T>(clips: T[], seed: string): T | null {
  if (!clips.length) return null;
  let h = 7;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) % 1_000_003;
  return clips[h % clips.length];
}

/** Ролик вставки для превью (360×640; движку — 1080×1920 из brand/broll) */
export const brollSrc = (theme: string) => `/broll/${theme}.mp4`;

/** Прозрачность вставки через t секунд после появления — как fade по альфе в движке */
export function brollOpacity(t: number) {
  return Math.max(0, Math.min(1, t / BROLL_FADE_IN, (BROLL_LEN - t) / BROLL_FADE_OUT));
}

/** Стоп-кадр на цитате: кадр замирает через 0.45 с после начала фразы и стоит до конца чёрно-белого окна,
 *  не дольше 4 с (тогда — последние 4 с), короче 0.8 с — без стоп-кадра. quote — окно cinemaQuote (время исходника) */
export const FREEZE_PUSH = 0.07;
export function cinemaFreeze(quote: Range | null, clipTime: (t: number) => number): [number, number] | null {
  if (!quote) return null;
  const b = clipTime(quote.end);
  const a = Math.max(clipTime(quote.start + 0.1) + 0.45, b - 4.0);
  return b - a >= 0.8 ? [Math.round(a * 1000) / 1000, Math.round(b * 1000) / 1000] : null;
}

/* ——— «Кино», часть 3: титр-концовка с главной мыслью и вспышки-переходы — как broll.py в движке ——— */

export const ENDCARD_LEN = 2.0;
const ENDCARD_MIN_CLIP = 10.0;
const ENDCARD_MAX_WORDS = 12;
export const FLASH_PEAK = 0.45;
const FLASH_IN = 0.05;
const FLASH_OUT = 0.22;

const cleanWord = (w: string) => w.trim().replace(/^[«"'(]+|[,.;:!?…»"')]+$/g, "");

/** Главная мысль клипа для титра-концовки: слова сильной цитаты из субтитров (2–12 слов), иначе хук.
 *  quote — окно cinemaQuote (на 0.1 с раньше фразы и на 0.35 с дольше); null — клип короткий или сказать нечего */
export function cinemaEndcard(
  quote: Range | null,
  phrases: { words: { text: string; start: number; end: number; filler?: boolean; manual?: boolean }[] }[],
  start: number,
  end: number,
  cuts: Range[],
  removeFillers: boolean,
  hook: string | null,
  total: number,
): string | null {
  if (total < ENDCARD_MIN_CLIP) return null;
  if (quote) {
    const q0 = quote.start + 0.1;
    const q1 = quote.end - 0.35;
    const words = phrases
      .flatMap((p) => p.words)
      .filter(
        (w) =>
          w.end > start &&
          w.start < end &&
          !(removeFillers && w.filler && !w.manual) &&
          !cuts.some((c) => c.start <= w.start && w.end <= c.end) &&
          w.start >= q0 - 0.05 &&
          w.end <= q1 + 0.05,
      )
      .map((w) => cleanWord(w.text))
      .filter(Boolean);
    if (words.length >= 2 && words.length <= ENDCARD_MAX_WORDS) return words.join(" ");
  }
  const text = (hook ?? "")
    .split(/\s+/)
    .map(cleanWord)
    .filter(Boolean)
    .join(" ");
  return text || null;
}

/** Вспышки-переходы (время клипа): вход и выход каждой вставки и смены говорящего; ближе 0.6 с — одна */
export function flashTimes(brolls: { at: number }[], speakerCuts: number[], total: number): number[] {
  const ts = [...brolls.map((b) => b.at), ...brolls.map((b) => b.at + BROLL_LEN), ...speakerCuts].sort((a, b) => a - b);
  const out: number[] = [];
  for (const t of ts) if (t > 0.3 && t < total - 0.4 && (!out.length || t - out[out.length - 1] >= 0.6)) out.push(t);
  return out;
}

/** Яркость вспышки через dt секунд от её момента (как fade по альфе в движке): 0.05 с разгорается, 0.22 с гаснет */
export function flashAlpha(dt: number) {
  if (dt <= -FLASH_IN || dt >= FLASH_OUT) return 0;
  return dt < 0 ? FLASH_PEAK * (1 + dt / FLASH_IN) : FLASH_PEAK * (1 - dt / FLASH_OUT);
}

/** Наезд стоп-кадра через t секунд из len — плавно от 1 до 1 + FREEZE_PUSH (как freeze_zoom в движке) */
export function freezeZoom(t: number, len: number) {
  const k = Math.min(Math.max(t / len, 0), 1);
  return 1 + FREEZE_PUSH * k * k * (3 - 2 * k);
}
