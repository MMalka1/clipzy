import type { Dict } from "../config";

/**
 * Витрина стиля монтажа «Кино» на главной (CinemaShowcase). steps — что происходит в демо-ролике и когда
 * (секунды ролика public/demo/cinema-compare*.mp4: хук до 3.2 с, сумма с 4.1 с, ч/б цитата 6.25–9.2 с, уход в темноту);
 * at — куда перематывать по нажатию: момент, где приём виден лучше всего.
 */
const ru = {
  badge: "Новое",
  title: ["Стиль ", "«Кино»"] as [string, string],
  lead: "Одна кнопка в редакторе — и подкаст выглядит как трейлер. Цвет, титры, цифры, цитату и музыку Clipzy подбирает сам.",
  steps: [
    { title: "Хук", text: "Заголовок въезжает крупным узким капсом, главное слово — золотом", start: 0, end: 3.6, at: 0.9 },
    { title: "Цифры", text: "Суммы и числа из речи всплывают объёмным золотом", start: 3.6, end: 6.25, at: 4.35 },
    { title: "Цитата", text: "Сильная фраза — чёрно-белым кадром и курсивом", start: 6.25, end: 9.2, at: 6.9 },
    { title: "Финал", text: "Уход в темноту под свою музыку — без проблем с правами", start: 9.2, end: 10, at: 9.25 },
  ],
  raw: "Как снято",
  film: "Кино",
  modeLabel: "Как показать ролик",
  stepLabel: (title: string) => `Перемотать к «${title}»`,
  cta: "Попробовать «Кино»",
  note: "Ролик собран самим Clipzy — без ручного монтажа",
  video: "/demo/cinema-compare.mp4",
  poster: "/demo/cinema-compare.jpg",
};

const en: typeof ru = {
  badge: "New",
  title: ["The ", "Cinema look"],
  lead: "One tap in the editor and a podcast looks like a trailer. Clipzy picks the color, titles, numbers, quote and music for you.",
  steps: [
    { title: "Hook", text: "The title slides in, tall caps with the key word in gold", start: 0, end: 3.6, at: 0.9 },
    { title: "Numbers", text: "Money and numbers from the speech pop up in 3D gold", start: 3.6, end: 6.25, at: 4.35 },
    { title: "Quote", text: "The strongest line goes black-and-white, in italics", start: 6.25, end: 9.2, at: 6.9 },
    { title: "Ending", text: "A fade to black over its own score — no rights trouble", start: 9.2, end: 10, at: 9.25 },
  ],
  raw: "As shot",
  film: "Cinema",
  modeLabel: "How to show the clip",
  stepLabel: (title: string) => `Jump to “${title}”`,
  cta: "Try Cinema",
  note: "This clip was made by Clipzy itself — no manual editing",
  video: "/demo/cinema-compare-en.mp4",
  poster: "/demo/cinema-compare-en.jpg",
};

const cinema: Dict<typeof ru> = { ru, en };
export default cinema;
