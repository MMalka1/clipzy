import type { Dict } from "../config";

/** Клипы, которые нашёл Clipzy: экран «Нашли N рилсов» после обработки и переключатель клипов над видео. */
const ru = {
  foundTitle: (n: number) => `Готово — нашли ${n} ${plural(n, "рилс", "рилса", "рилсов")}`,
  foundHint: "Самые сильные моменты видео, сильнейшие — первыми. Откройте любой, поправьте и скачайте.",
  open: "Открыть",
  score: (n: number) => `сила ${n}`,
  scoreHint: "Насколько сильный момент: цепляющее начало, эмоции, законченная мысль",
  sec: (n: number) => `${n} с`,
  locked: "Во Free из этого видео уже скачано 2 клипа",
  downloadAll: (n: number) => `Скачать все ${n}`,
  later: "Смотреть первый",
  close: "Закрыть",
  clipOf: (i: number, n: number) => `Клип ${i} из ${n}`,
  whole: "Всё видео целиком",
  prev: "Предыдущий клип",
  next: "Следующий клип",
  all: "Все клипы",
  allHint: "Все рилсы, которые Clipzy нашёл в видео",
};

const en: typeof ru = {
  foundTitle: (n: number) => `Done — we found ${n} ${n === 1 ? "reel" : "reels"}`,
  foundHint: "The strongest moments of the video, best first. Open any of them, polish it and download.",
  open: "Open",
  score: (n: number) => `score ${n}`,
  scoreHint: "How strong the moment is: a hooky start, emotion, a complete thought",
  sec: (n: number) => `${n} s`,
  locked: "On Free you've already downloaded 2 clips from this video",
  downloadAll: (n: number) => `Download all ${n}`,
  later: "Watch the first one",
  close: "Close",
  clipOf: (i: number, n: number) => `Clip ${i} of ${n}`,
  whole: "The whole video",
  prev: "Previous clip",
  next: "Next clip",
  all: "All clips",
  allHint: "All the reels Clipzy found in the video",
};

function plural(n: number, one: string, few: string, many: string) {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

const clips: Dict<typeof ru> = { ru, en };
export default clips;
