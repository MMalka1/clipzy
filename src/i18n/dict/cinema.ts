import type { Dict } from "../config";

/** Витрина стиля монтажа «Кино» на главной (CinemaShowcase). */
const ru = {
  badge: "Новое",
  title: ["Стиль ", "«Кино»"] as [string, string],
  lead: "Одна кнопка в редакторе — и подкаст выглядит как трейлер. Clipzy сам подбирает цвет, титры, цифры, цитату и музыку.",
  points: [
    "Киношный цвет, виньетка и зерно",
    "Хук и титры узким капсом с золотом",
    "Суммы и цифры — крупно, объёмным золотом",
    "Сильная фраза — чёрно-белым кадром и курсивом",
    "Своя музыка без проблем с авторскими правами",
  ],
  cta: "Попробовать «Кино»",
  before: "Как снято",
  after: "Кино",
  drag: "Тяните шторку",
  aria: "Сравнение: обычный кадр и стиль «Кино»",
  video: "/demo/cinema-compare.mp4",
  poster: "/demo/cinema-compare.jpg",
};

const en: typeof ru = {
  badge: "New",
  title: ["The ", "Cinema look"],
  lead: "One tap in the editor and a podcast looks like a trailer. Clipzy picks the color, titles, numbers, quote and music for you.",
  points: [
    "Film-like color, vignette and grain",
    "Hook and captions in tall caps with gold",
    "Money and numbers — big, in 3D gold",
    "The strongest line in black-and-white italics",
    "Its own score — no copyright trouble",
  ],
  cta: "Try Cinema",
  before: "As shot",
  after: "Cinema",
  drag: "Drag the curtain",
  aria: "Comparison: plain shot and the Cinema look",
  video: "/demo/cinema-compare-en.mp4",
  poster: "/demo/cinema-compare-en.jpg",
};

const cinema: Dict<typeof ru> = { ru, en };
export default cinema;
