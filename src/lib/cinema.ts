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
    if (q.start < lo || q.end > end - 1.0 || cuts.some((c) => c.start < q.end && q.start < c.end)) continue;
    if (!best || q.score > best.score || (q.score === best.score && q.start > best.start)) best = q;
  }
  // Окно чёрно-белого: чуть раньше фразы и на 0.35 с дольше — мысль «повисает»
  return best && best.score >= 1.7 ? { start: best.start - 0.1, end: best.end + 0.35 } : null;
}

/** Крупные суммы клипа: акценты с подписью — не в хуке, не чаще раза в 3.5 с, до трёх */
export function cinemaCallouts(
  plan: EditPlan | null | undefined,
  start: number,
  end: number,
  cuts: Range[],
  hook: boolean,
): { at: number; label: string }[] {
  const out: { at: number; label: string }[] = [];
  let last = -99;
  const accents = [...(plan?.accents ?? [])].sort((a, b) => (a.at ?? a.start) - (b.at ?? b.start));
  for (const a of accents) {
    if (!a.label || a.at == null) continue;
    if (a.at < start + (hook ? 3.2 : 0.8) || a.at > end - 1.2 || cuts.some((c) => c.start <= a.at! && a.at! <= c.end)) continue;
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

/** Золотые слова хука: последнее и слова с цифрами — как gold_word в движке */
export const goldWord = (word: string, i: number, n: number) => i === n - 1 || /\d/.test(word);
