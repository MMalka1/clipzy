import type { Dict } from "../config";

/** Звук и темп клипа: «Чистый звук», скорость, «Холодное начало» — и короткие подписи шапки редактора на телефоне. */
const ru = {
  clean: {
    title: "Чистый звук",
    hint: "Убирает гул и шум, выравнивает громкость",
    note: "Слышно в готовом видео — превью играет звук как в исходнике",
  },
  tempo: {
    title: "Темп",
    speed: "Скорость",
    hint: "Клип играет быстрее, голос — без «мультяшности». Субтитры, зум и эффекты идут в такт",
    outro: "Концовка с логотипом — без ускорения",
    /** Сколько будет длиться клип: было → стало */
    length: (from: string, to: string) => `Клип: ${from} → ${to}`,
  },
  cold: {
    title: "Холодное начало",
    hint: "Сильный момент клипа играет первым как тизер, потом вспышка и клип с начала",
    jump: (a: string, b: string, text: string) => `Тизер ${a}–${b}: «${text}». Перейти к нему`,
    next: "другой момент",
    nextHint: "Следующий по силе момент клипа",
    nth: (i: number, n: number) => `Момент ${i} из ${n}`,
    only: "Других подходящих моментов в клипе нет",
    pick: "выбрать фразу",
    pickHint: "Выбрать фразу для тизера на таймлайне или в списке",
    picking: "Нажмите фразу на таймлайне или здесь",
    phrases: "Фразы клипа",
    strong: "сильный момент",
    usePhrase: (at: string, text: string) => `Тизер с фразы ${at}: «${text}»`,
    cancel: "Отменить выбор фразы",
    chosen: (a: string, b: string) => `Тизер: ${a}–${b}`,
    cutAway: "Эта фраза не попадает в клип — выберите другую",
    none: "Не нашлось момента: нужна речь хотя бы на полторы секунды",
    off: "Холодное начало выключено",
    badge: "тизер",
    moveLabel: "Тизер на таймлайне: перетащить",
    inLabel: "Начало тизера",
    outLabel: "Конец тизера",
    dragHint: "Тяните тизер целиком или за края (1–4 с). Края липнут к словам, с Alt — нет. Стрелки — по 0,1 с, с Shift — по секунде",
    length: (s: string) => `${s} с`,
    quote: (text: string) => `«${text}»`,
  },
  header: {
    exportShort: "Экспорт",
    unlockShort: "Pro",
  },
};

const en: typeof ru = {
  clean: {
    title: "Clean audio",
    hint: "Removes hum and noise, evens out the volume",
    note: "Applied to the finished video — the preview plays the original sound",
  },
  tempo: {
    title: "Pace",
    speed: "Speed",
    hint: "The clip plays faster and the voice stays natural. Captions, zoom and effects keep in sync",
    outro: "The logo outro plays at normal speed",
    length: (from: string, to: string) => `Clip: ${from} → ${to}`,
  },
  cold: {
    title: "Cold open",
    hint: "A strong moment of the clip plays first as a teaser, then a flash and the clip from the start",
    jump: (a: string, b: string, text: string) => `Teaser ${a}–${b}: “${text}”. Go to it`,
    next: "another moment",
    nextHint: "The next strongest moment of the clip",
    nth: (i: number, n: number) => `Moment ${i} of ${n}`,
    only: "There are no other suitable moments in this clip",
    pick: "pick a phrase",
    pickHint: "Pick the teaser phrase on the timeline or in the list",
    picking: "Click a phrase on the timeline or here",
    phrases: "Clip phrases",
    strong: "strong moment",
    usePhrase: (at: string, text: string) => `Teaser from the phrase at ${at}: “${text}”`,
    cancel: "Cancel picking",
    chosen: (a: string, b: string) => `Teaser: ${a}–${b}`,
    cutAway: "This phrase isn't in the clip — pick another one",
    none: "No moment found: it needs at least a second and a half of speech",
    off: "Cold open is off",
    badge: "teaser",
    moveLabel: "Teaser on the timeline: drag",
    inLabel: "Teaser start",
    outLabel: "Teaser end",
    dragHint: "Drag the teaser or its edges (1–4 s). Edges snap to words, hold Alt to move freely. Arrows move by 0.1 s, Shift by 1 s",
    length: (s: string) => `${s} s`,
    quote: (text: string) => `“${text}”`,
  },
  header: {
    exportShort: "Export",
    unlockShort: "Pro",
  },
};

const av: Dict<typeof ru> = { ru, en };
export default av;
