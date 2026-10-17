import type { Dict } from "../config";

/**
 * Витрина стиля монтажа «Кино» на главной (CinemaShowcase). steps — кадры монтажного листа: что происходит в
 * демо-ролике и когда (секунды ролика public/demo/cinema-compare*.mp4: хук до 3.2 с, сумма с 4.1 с, ч/б цитата
 * 6.25–9.2 с, уход в темноту); at — куда перематывать по нажатию: момент, где приём виден лучше всего.
 * shots — миниатюры кадров одной полосой, по порядку steps (кадры 0.6, 4.5, 6.8 и 9.78 с из «Кино»-половины ролика).
 */
const ru = {
  badge: "новое — стиль монтажа",
  title: "Стиль «Кино»",
  mark: "«Кино»",
  lead: "Одна кнопка в редакторе — и подкаст выглядит как трейлер. Цвет, титры, цифры, цитату и музыку Clipzy подбирает сам.",
  sheet: "Монтажный лист",
  sheetMeta: "«Кино» · 0:10",
  cols: ["Кадр", "Что делает Clipzy"] as [string, string],
  steps: [
    { title: "Хук", text: "Заголовок въезжает крупным узким капсом, главное слово — золотом", start: 0, end: 3.6, at: 0.9 },
    { title: "Цифры", text: "Суммы и числа из речи всплывают объёмным золотом", start: 3.6, end: 6.25, at: 4.35 },
    { title: "Цитата", text: "Сильная фраза — чёрно-белым стоп-кадром и курсивом", start: 6.25, end: 9.2, at: 6.9 },
    { title: "Финал", text: "Уход в темноту под свою музыку — без проблем с правами", start: 9.2, end: 10, at: 9.25 },
  ],
  editor: "Монтажёр: Clipzy",
  stamp: ["Снято!", "руками — 0 мин"] as [string, string],
  raw: "Как снято",
  film: "Кино",
  slate: { raw: "Дубль 1 · как снято", film: "Дубль 2 · «Кино»" },
  compare: "переключите — сравните",
  modeLabel: "Как показать ролик",
  stepLabel: (title: string) => `Перемотать к «${title}»`,
  cta: "Попробовать «Кино»",
  note: "Ролик собран самим Clipzy — без ручного монтажа",
  video: "/demo/cinema-compare.mp4",
  poster: "/demo/cinema-compare.jpg",
  shots: "/demo/cinema-shots.jpg",
};

const en: typeof ru = {
  badge: "new editing style",
  title: "The Cinema look",
  mark: "Cinema",
  lead: "One tap in the editor and a podcast looks like a trailer. Clipzy picks the color, titles, numbers, quote and music for you.",
  sheet: "Edit sheet",
  sheetMeta: "Cinema · 0:10",
  cols: ["Shot", "What Clipzy does"],
  steps: [
    { title: "Hook", text: "The title slides in, tall caps with the key word in gold", start: 0, end: 3.6, at: 0.9 },
    { title: "Numbers", text: "Money and numbers from the speech pop up in 3D gold", start: 3.6, end: 6.25, at: 4.35 },
    { title: "Quote", text: "The strongest line becomes a black-and-white freeze-frame, in italics", start: 6.25, end: 9.2, at: 6.9 },
    { title: "Ending", text: "A fade to black over its own score — no rights trouble", start: 9.2, end: 10, at: 9.25 },
  ],
  editor: "Editor: Clipzy",
  stamp: ["Cut!", "0 min by hand"],
  raw: "As shot",
  film: "Cinema",
  slate: { raw: "Take 1 · as shot", film: "Take 2 · Cinema" },
  compare: "flip it and compare",
  modeLabel: "How to show the clip",
  stepLabel: (title: string) => `Jump to “${title}”`,
  cta: "Try Cinema",
  note: "This clip was made by Clipzy itself — no manual editing",
  video: "/demo/cinema-compare-en.mp4",
  poster: "/demo/cinema-compare-en.jpg",
  shots: "/demo/cinema-shots-en.jpg",
};

const cinema: Dict<typeof ru> = { ru, en };
export default cinema;
