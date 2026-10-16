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
