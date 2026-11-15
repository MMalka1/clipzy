import type { Dict } from "../config";
import { CAPTION_STYLES } from "@/lib/captions";

const STYLE_COUNT = CAPTION_STYLES.length;

/**
 * Тексты тёмной главной, которых нет в landing.ts (там — заголовок, функции, цены, вопросы).
 * Только то, что движок умеет на самом деле: цифры — из настроек движка и тарифов.
 */
const ru = {
  scroll: "листайте",
  rec: "идёт запись",
  watch: "Как это работает",
  // манифест читается как субтитры: слова из marks подсвечиваются плашкой, как активное слово в рилсе
  manifesto:
    "Вы записали эфир на час. Clipzy слушает его целиком, находит сильные куски, вырезает «э-⁠э» и паузы, держит лицо в кадре и ставит субтитры в такт голосу. Вам остаётся нажать «Скачать».",
  timeline: {
    kicker: "как это работает",
    title: "Сам находит, где сильно",
    text: "Слушает запись целиком и отмечает законченные мысли — те, что досмотрят до конца.",
    total: "час записи",
    hit: "сильный момент",
    clip: "клип",
    sec: "с",
    done: "Субтитры по словам, хук на первые три секунды, кадр на лице — в каждом клипе.",
    // подписи шкалы — минуты часовой записи
    ruler: ["00:00", "10:00", "20:00", "30:00", "40:00", "50:00", "60:00"],
  },
  crop: {
    kicker: "кадр сам",
    title: "16:9 становится 9:16",
    steps: [
      ["Широкий кадр", "Обычная запись подкаста: двое за столом, никто ничего не монтировал."],
      ["Кадр на лице", "Движок ищет, кто говорит, и ставит вертикальное окно на него."],
      ["Готовый рилс", "Субтитры по словам, хук сверху, водяной знак только во Free."],
    ] as [string, string][],
    tag: "кадр 9:16",
  },
  studio: {
    kicker: "стили субтитров",
    count: `${STYLE_COUNT} стилей · любой цвет`,
    now: "сейчас",
  },
  // Раздел для стримеров. Факты — как в режиме «Стрим» редактора (тариф Studio): до 4 часов, 10 клипов,
  // вебка сверху, игра снизу, файл или ссылка с Twitch и VK
  stream: {
    kicker: "для стримеров",
    game: "GTA 6",
    title: "выходит 19 ноября",
    titleOut: "уже вышла",
    text: "Стримьте релиз, а нарезку оставьте Clipzy. Из записи стрима до 4 часов он сам достаёт 10 лучших моментов и собирает вертикальные клипы: вебка сверху, игра снизу, субтитры на стыке и хук. С любой другой игрой — так же.",
    points: ["Файл или ссылка с Twitch и VK", "Стрим до 4 часов", "10 клипов за один заход"],
    units: ["дней", "часов", "минут", "секунд"],
    until: "до релиза",
    cta: "Нарезать стрим",
    plan: "режим «Стрим» — в тарифе Studio",
    cam: "вебка",
    play: "игра",
    hook: "Первая погоня в GTA 6",
    caption: ["я", "не", "верю", "что", "выжил"],
    note: "схема клипа · в окне игры — официальный трейлер GTA 6, © Rockstar Games",
  },
  stats: {
    kicker: "в цифрах",
    title: "Что он делает за вас",
    items: [
      { value: STYLE_COUNT, suffix: "", label: "стилей субтитров — и любой цвет подсветки" },
      { value: 3, suffix: " с", label: "на хук: первые секунды решают, пролистают или нет" },
      { value: 0.45, suffix: " с", label: "пауза длиннее этого вырезается сама", decimals: 2 },
      { value: 4, suffix: " ч", label: "стрима в Studio — 10 лучших моментов сами" },
    ],
  },
  features: { kicker: "что умеет" },
  plans: { ghost: "ТАРИФЫ", kicker: "цены", popular: "берут чаще", choose: "Выбрать", start: "Начать бесплатно" },
  faq: { kicker: "вопросы" },
};

const en: typeof ru = {
  scroll: "scroll",
  rec: "recording",
  watch: "How it works",
  manifesto:
    "You recorded an hour-long stream. Clipzy listens to all of it, finds the strong moments, cuts the “uhm”s and pauses, keeps the face in frame and times captions to the voice. All that’s left is to hit “Download”.",
  timeline: {
    kicker: "how it works",
    title: "It finds the strong parts",
    text: "It listens to the whole recording and marks complete thoughts — the ones people watch to the end.",
    total: "an hour of footage",
    hit: "strong moment",
    clip: "clip",
    sec: "s",
    done: "Word-by-word captions, a hook for the first three seconds, the face in frame — in every clip.",
    ruler: ["00:00", "10:00", "20:00", "30:00", "40:00", "50:00", "60:00"],
  },
  crop: {
    kicker: "auto framing",
    title: "16:9 turns into 9:16",
    steps: [
      ["Wide shot", "A plain podcast recording: two people at a table, nobody edited anything."],
      ["Frame on the face", "The engine finds who is talking and puts the vertical window on them."],
      ["Ready reel", "Word-by-word captions, a hook on top, a watermark only on Free."],
    ] as [string, string][],
    tag: "9:16 frame",
  },
  studio: {
    kicker: "caption styles",
    count: `${STYLE_COUNT} styles · any colour`,
    now: "now",
  },
  stream: {
    kicker: "for streamers",
    game: "GTA 6",
    title: "is out on November 19",
    titleOut: "is out",
    text: "Stream the launch and leave the cutting to Clipzy. From a stream recording up to 4 hours long it pulls the 10 best moments and builds vertical clips: webcam on top, game below, captions at the seam and a hook. Works the same with any other game.",
    points: ["A file or a Twitch / VK link", "Streams up to 4 hours", "10 clips in one go"],
    units: ["days", "hours", "minutes", "seconds"],
    until: "until launch",
    cta: "Clip a stream",
    plan: "Stream mode is part of the Studio plan",
    cam: "webcam",
    play: "game",
    hook: "First chase in GTA 6",
    caption: ["no", "way", "I", "survived", "that"],
    note: "a mock-up · the game window shows the official GTA 6 trailer, © Rockstar Games",
  },
  stats: {
    kicker: "by the numbers",
    title: "What it does for you",
    items: [
      { value: STYLE_COUNT, suffix: "", label: "caption styles — and any highlight colour" },
      { value: 3, suffix: " s", label: "for the hook: the first seconds decide the swipe" },
      { value: 0.45, suffix: " s", label: "any pause longer than this is cut", decimals: 2 },
      { value: 4, suffix: " h", label: "of stream on Studio — top 10 moments, automatically" },
    ],
  },
  features: { kicker: "features" },
  plans: { ghost: "PLANS", kicker: "pricing", popular: "most popular", choose: "Choose", start: "Start free" },
  faq: { kicker: "questions" },
};

const night: Dict<typeof ru> = { ru, en };
export default night;
