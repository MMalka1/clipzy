import type { Dict } from "../config";

/** Ссылка на клип: кнопка в окне экспорта и страница /c/<id> */
const ru = {
  button: "Ссылка на клип",
  hint: "Страница с плеером — скиньте другу или клиенту. Живёт 30 дней.",
  preparing: "Готовим обложку…",
  uploading: (p: number) => `Загружаем… ${Math.round(p)}%`,
  copy: "Скопировать",
  copied: "Скопировано",
  telegram: "Отправить в Telegram",
  open: "Открыть",
  tooMany: "На сегодня ссылок хватит — попробуйте завтра.",
  failed: "Не получилось сделать ссылку. Попробуйте ещё раз.",
  shareText: "Смотри, что нарезал",
  // страница /c/<id>
  metaTitle: (title: string) => (title ? `${title} — Clipzy` : "Клип — Clipzy"),
  ogDescription: "Рилс нарезан из длинного видео в Clipzy — субтитры, хук и кадр на лице сами.",
  stamp: "Сделано в Clipzy",
  stampSmall: "монтаж — 0 мин",
  title: "Этот рилс нарезал Clipzy",
  mark: "Clipzy",
  text: "Из длинной записи — эфира, подкаста, интервью — Clipzy сам находит сильные куски, ставит субтитры в такт голосу и отдаёт вертикальные ролики.",
  cta: "Нарезать своё видео",
  free: "Первое видео — без регистрации и бесплатно",
  note: "это вырезано из длинной записи",
};

const en: typeof ru = {
  button: "Clip link",
  hint: "A page with a player — send it to a friend or a client. Lives for 30 days.",
  preparing: "Preparing the cover…",
  uploading: (p: number) => `Uploading… ${Math.round(p)}%`,
  copy: "Copy",
  copied: "Copied",
  telegram: "Send via Telegram",
  open: "Open",
  tooMany: "That's enough links for today — try again tomorrow.",
  failed: "Couldn't make a link. Please try again.",
  shareText: "Look what I cut",
  metaTitle: (title: string) => (title ? `${title} — Clipzy` : "Clip — Clipzy"),
  ogDescription: "A reel cut from a long video with Clipzy — captions, hook and face framing done automatically.",
  stamp: "Made with Clipzy",
  stampSmall: "editing — 0 min",
  title: "This reel was cut by Clipzy",
  mark: "Clipzy",
  text: "From a long recording — a stream, podcast or interview — Clipzy finds the strong moments, adds captions timed to the voice and hands you vertical clips.",
  cta: "Cut my own video",
  free: "Your first video is free, no sign-up",
  note: "cut from a long recording",
};

const share: Dict<typeof ru> = { ru, en };
export default share;
