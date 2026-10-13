/**
 * «Холодное начало»: короткий сильный момент клипа (1,5–3,5 с) играет первым как тизер, затем вспышка и клип
 * с начала. Здесь — подбор таких моментов и проверка, что момент остался в клипе после обрезки и вырезок.
 * Все времена — исходника, как у субтитров и вырезок (coldOpen в RenderOptions).
 */
import type { Phrase } from "./engine";
import type { ClipSfx3, SfxKit, SfxStyle } from "./sfx";

type Range = { start: number; end: number };

/** Что принимает движок: от 1 до 4 секунд исходника */
export const COLD_MIN = 1;
export const COLD_MAX = 4;
/** Какой длины момент предлагаем сами: короче — не успевает зацепить, длиннее — уже пересказ, а не тизер */
const PICK_MIN = 1.5;
const PICK_MAX = 3.5;
const PICK_BEST = 2.6;
/** Запас вокруг слов: тизер не обрезает первый и последний звук */
const PAD_IN = 0.1;
const PAD_OUT = 0.15;
/** Пауза между словами, после которой начинается новая мысль */
const THOUGHT_GAP = 0.35;
const MAX_SUGGESTIONS = 8;

/** Предложенный момент: границы (уже внутри оставленного), сила и текст — для подписи в «Монтаже» */
export type ColdPick = Range & { score: number; text: string };

/*
 * Слова с эмоцией — основы (ё → е): на них зритель цепляется в первые секунды. Цифры, деньги, ошибки и секреты
 * движок уже отметил сам (word.key и акценты плана), здесь — то, чего в его списках нет
 */
const EMOTION = [
  "невероятн", "потрясающ", "шок", "ужас", "кошмар", "обожа", "ненави", "бесит", "люблю", "лучш", "худш",
  "никогда", "навсегда", "всегда", "офигенн", "круто", "жесть", "капец", "вау", "боже", "серьезн",
  "честно", "правд", "секрет", "ошибк", "главн", "важн", "опасн", "страшн", "смешн", "безум", "гениальн",
  "провал", "катастроф", "мечт", "счасть", "бомб", "огонь", "реально", "внимани", "запомн", "стоп",
  "представь", "прикинь", "никто",
  "amazing", "insane", "crazy", "never", "always", "best", "worst", "love", "hate", "wow", "secret", "mistake",
  "honest", "serious", "huge", "terrible", "awful", "incredible", "shock", "dangerous", "genius", "dream",
  "stop", "imagine", "literally", "biggest", "nobody",
];

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}-]+/gu, "");

/** Короткие основы («шок», «вау») — целым словом или с коротким окончанием: «шоколад» — не «шок» */
function emotional(text: string) {
  const t = norm(text);
  if (t.length < 3) return false;
  return EMOTION.some((st) => t.startsWith(st) && t.length - st.length <= (st.length <= 4 ? 2 : 6));
}

/** Сколько секунд из [r.start, r.end] останется в клипе */
function keptIn(r: Range, intervals: Range[]) {
  let s = 0;
  for (const k of intervals) s += Math.max(0, Math.min(k.end, r.end) - Math.max(k.start, r.start));
  return s;
}

/**
 * Момент так, как его получит движок: начало и конец — внутри оставленных кусков клипа (начало в вырезанном
 * сдвигается к следующему куску, конец — к предыдущему), не длиннее 4 с, и в клипе от него остаётся хотя бы секунда.
 * null — момент вырезали или обрезали вместе с краем клипа.
 */
export function fitCold(r: Range, intervals: Range[]): Range | null {
  const first = intervals.find((k) => k.end > r.start + 0.05);
  if (!first) return null;
  // Миллисекунды — внутрь куска: округление не должно вывести край в вырезанное
  const a = Math.ceil(Math.max(r.start, first.start + (r.start < first.start ? 0.01 : 0)) * 1000) / 1000;
  let b = Math.min(r.end, a + COLD_MAX);
  let last: Range | undefined;
  for (const k of intervals) if (k.start < b - 0.05) last = k;
  if (!last || last.end <= a) return null;
  b = Math.floor(Math.min(b, last.end - (b > last.end ? 0.01 : 0)) * 1000) / 1000;
  const out = { start: a, end: b };
  if (b - a < COLD_MIN || keptIn(out, intervals) < COLD_MIN) return null;
  return out;
}

/** Куски тизера: момент без вырезанного внутри — так превью его и играет */
export function coldParts(r: Range | null, intervals: Range[]): Range[] {
  if (!r) return [];
  return intervals
    .map((k) => ({ start: Math.max(k.start, r.start), end: Math.min(k.end, r.end) }))
    .filter((k) => k.end - k.start > 0.05);
}

type W = { text: string; start: number; end: number; pi: number; sc: number };
/** Отрезок слов i..j: сила, границы с запасом (ещё не подогнанные к вырезкам) и задевает ли он первую фразу */
type Cand = Range & { i: number; j: number; score: number; first: boolean };

/** Слова клипа, которые останутся в рилсе, — с силой каждого слова для тизера */
function clipWords(phrases: Phrase[], intervals: Range[], accents: { start: number; score?: number }[], removeFillers: boolean) {
  const inside = (t: number) => intervals.some((k) => t >= k.start && t <= k.end);
  const ws: W[] = [];
  phrases.forEach((p, pi) => {
    const kept = p.words.filter((w) => !(removeFillers && w.filler && !w.manual) && inside((w.start + w.end) / 2));
    kept.forEach((w, k) => {
      let sc = 0;
      if (w.key) sc += 2; // цифры, деньги, «секрет» — движок отметил при расшифровке
      if (/\d/.test(w.text)) sc += 1.5;
      if (emotional(w.text)) sc += 1.5;
      if (w.text.includes("?")) sc += 2.5; // вопрос — лучший крючок: зритель ждёт ответ
      if (w.text.includes("!")) sc += 2;
      if (p.emoji && k === kept.length - 1) sc += 0.5;
      ws.push({ text: w.text, start: w.start, end: w.end, pi, sc });
    });
  });
  ws.sort((x, y) => x.start - y.start);
  // Акцент монтажного плана (самое сильное слово предложения) — к слову, на котором он стоит
  for (const a of accents) {
    const w = ws.find((x) => a.start >= x.start - 0.05 && a.start < x.end + 0.05);
    if (w) w.sc += 1.5 + 0.4 * Math.min(a.score ?? 2.5, 5);
  }
  return ws;
}

/**
 * Все отрезки слов длиной 1,5–3,5 с с оценкой. Сумма силы слов — по префиксным суммам, а подгонка к вырезкам
 * (fitCold) — потом и только для тех, кого берём: в режиме «всё видео» слов тысячи
 */
function candidates(ws: W[], maxSpan = PICK_MAX): Cand[] {
  const n = ws.length;
  if (!n) return [];
  const pre = [0];
  const gaps = [0];
  for (let k = 0; k < n; k++) {
    pre.push(pre[k] + ws[k].sc);
    gaps.push(gaps[k] + (k > 0 && ws[k].start - ws[k - 1].end > 0.8 ? 1 : 0));
  }
  const firstPi = ws[0].pi;
  // Естественные края: начало фразы или мысли после паузы, конец фразы или знак препинания
  const isStart = (i: number) =>
    i === 0 || ws[i].pi !== ws[i - 1].pi || /[.!?…]$/.test(ws[i - 1].text) || ws[i].start - ws[i - 1].end > THOUGHT_GAP;
  const isEnd = (j: number) =>
    j === n - 1 || ws[j + 1].pi !== ws[j].pi || /[.!?…,;:]$/.test(ws[j].text) || ws[j + 1].start - ws[j].end > THOUGHT_GAP;
  const out: Cand[] = [];
  for (let i = 0; i < n; i++) {
    const s0 = isStart(i) ? 1 : 0;
    // Не задеваем соседние слова: тизер начинается и кончается на своих
    const lo = i > 0 ? Math.min(ws[i - 1].end + 0.02, ws[i].start) : -Infinity;
    for (let j = i; j < n; j++) {
      const span = ws[j].end - ws[i].start;
      if (span > maxSpan) break;
      if (span < PICK_MIN) continue;
      let score = pre[j + 1] - pre[i];
      score += 1 - Math.abs(span - PICK_BEST) / 1.5; // ближе к 2,6 с — лучше
      score += s0 + (isEnd(j) ? 1 : 0) + 0.1 * (j - i + 1);
      score -= gaps[j + 1] - gaps[i + 1]; // длинная пауза внутри — это уже две мысли
      const hi = j < n - 1 ? Math.max(ws[j + 1].start - 0.02, ws[j].end) : Infinity;
      out.push({
        start: Math.max(ws[i].start - PAD_IN, lo),
        end: Math.min(ws[j].end + PAD_OUT, hi),
        i,
        j,
        score,
        first: ws[i].pi === firstPi,
      });
    }
  }
  return out;
}

const textOf = (ws: W[], c: Cand) =>
  ws
    .slice(c.i, c.j + 1)
    .map((w) => w.text)
    .join(" ");

/**
 * Самые сильные моменты клипа для «Холодного начала» — по убыванию силы, не пересекаются между собой.
 * Сила: слова, которые движок отметил ключевыми, акценты монтажного плана, цифры, вопросы и восклицания,
 * слова с эмоцией. Первую фразу клипа не берём (она и так прозвучит первой), разве что больше нечего.
 */
export function coldSuggestions(
  phrases: Phrase[],
  intervals: Range[],
  accents: { start: number; score?: number }[],
  removeFillers: boolean,
): ColdPick[] {
  const ws = clipWords(phrases, intervals, accents, removeFillers);
  const all = candidates(ws).sort((x, y) => y.score - x.score);
  const picked: (ColdPick & { first: boolean })[] = [];
  for (const c of all) {
    if (picked.length >= MAX_SUGGESTIONS) break;
    const fit = fitCold(c, intervals);
    if (!fit || picked.some((p) => fit.start < p.end - 0.1 && fit.end > p.start + 0.1)) continue;
    picked.push({ ...fit, score: c.score, text: textOf(ws, c), first: c.first });
  }
  const rest = picked.filter((c) => !c.first);
  return (rest.length ? rest : picked.slice(0, 1)).map(({ start, end, score, text }) => ({ start, end, score, text }));
}

/**
 * «Выбрать фразу»: лучший момент вокруг фразы, которую выбрал человек. Фраза до 4 с (с запасом вокруг слов) — целиком,
 * длинная — её самый сильный кусок, короткая — вместе с соседними словами. Первую фразу человек может выбрать сам.
 * null — фразу вырезали.
 */
export function coldForPhrase(
  phrase: Range,
  phrases: Phrase[],
  intervals: Range[],
  accents: { start: number; score?: number }[],
  removeFillers: boolean,
): ColdPick | null {
  const ws = clipWords(phrases, intervals, accents, removeFillers);
  const len = Math.max(phrase.end - phrase.start, 0.01);
  const ranked = candidates(ws, COLD_MAX - PAD_IN - PAD_OUT)
    .map((c) => {
      const over = Math.max(0, Math.min(c.end, phrase.end) - Math.max(c.start, phrase.start));
      // Главное — чтобы вошла выбранная фраза: её доля весит больше силы слов, чужие слова — в минус
      return { c, over, rank: c.score + 6 * Math.min(over / len, 1) - 2 * ((c.end - c.start - over) / (c.end - c.start)) };
    })
    .filter((x) => x.over > 0)
    .sort((x, y) => y.rank - x.rank);
  for (const { c } of ranked) {
    const fit = fitCold(c, intervals);
    if (fit) return { ...fit, score: c.score, text: textOf(ws, c) };
  }
  return null;
}

/**
 * «Вжух» на стыке тизера и клипа — для превью: сэмпл семейства whoosh с громкостью, как у «вжуха» хука в sfx_logic
 * (относительно голоса), и offset — сколько секунд сэмпла пропустить, чтобы его пик пришёлся сразу на склейку.
 * null — эффекты выключены или такого звука в наборе нет.
 */
export function coldWhoosh(
  kit: SfxKit,
  style: SfxStyle,
  volume: number,
  voiceDb: number | null,
): (ClipSfx3 & { offset: number }) | null {
  const R = kit.rules;
  const P = R.presets[style];
  const name = (kit.families.whoosh ?? kit.families.swish ?? [])[0];
  const smp = name ? kit.samples[name] : undefined;
  if (style === "off" || !P || !smp || volume <= 0) return null;
  const [lo, hi] = R.voiceClamp;
  const voiceRef = Math.min(Math.max(voiceDb ?? R.voiceDefault, lo), hi) + R.voiceRefOffset;
  const gdb = voiceRef + (P.rel.hook_out ?? -16) - smp.refDb + (Math.min(volume, 100) - 70) / 4;
  const gain = Math.min(10 ** (gdb / 20), R.maxGain);
  return { a: 0, t: 0, type: name, fam: smp.fam, gain, rate: 1, offset: Math.max(0, smp.peak - 0.06) };
}
