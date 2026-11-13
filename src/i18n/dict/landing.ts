import type { Dict } from "../config";
import { CAPTION_STYLES } from "@/lib/captions";

const STYLE_COUNT = CAPTION_STYLES.length;

/** Тексты лендинга (главная), живой примерки стилей и формы раннего доступа. */
const ru = {
  logoHome: "Clipzy — на главную",
  navMain: "Основная навигация",
  navFooter: "Нижняя навигация",
  nav: {
    example: "Пример",
    features: "Что умеет",
    pricing: "Цены",
    faq: "Вопросы",
  },
  // меню на телефоне и планшете: разделы страницы, язык и вход
  menu: {
    open: "Открыть меню",
    close: "Закрыть меню",
    toc: "оглавление",
    lang: "Язык",
  },
  skip: "К содержимому",
  tryIt: "Попробовать",
  tryItLong: "Попробовать бесплатно",
  editor: "Редактор",
  // ролики с «вшитыми» субтитрами на языке страницы: /demo/reel-1{suffix}.mp4
  reelSuffix: "",
  // Страницы под поисковые запросы (/narezka-podkasta и др.) — только на русском; в EN показываем пометку
  seoNote: "",

  hero: {
    badge: "первое видео — все клипы бесплатно",
    title: "Режет ваши эфиры на рилсы.",
    titleMarker: "Сам.",
    aside: "ну, почти сам: хук можно поправить",
    lead: "Загружаете запись эфира, подкаста или интервью. Clipzy находит сильные куски, вырезает «э-⁠э» и паузы, ставит субтитры в такт голосу и отдаёт вертикальные ролики.",
    cta: "Нарезать своё видео",
    ctaSecondary: "Сначала посмотреть пример",
    trust: ["Попробовать — без регистрации", "Прямо в браузере", "Файл или ссылка с VK Видео, Rutube"],
    reel1Label: "Пример рилса: стиль «Бит» с хуком",
    reel3Label: "Пример рилса: стиль «Стикеры»",
    slate1: "стиль «Бит» + хук · 9:16",
    slate3: "стиль «Стикеры» · 9:16",
    reelsNote: "не макеты: это собрал движок Clipzy",
  },

  // Две бегущие ленты-скотча: только то, что движок умеет на самом деле
  tape: {
    a: [
      "эфир → рилсы",
      "подкаст → 9:16",
      "интервью → шортсы",
      "«э-⁠э» → в корзину",
      `${STYLE_COUNT} стилей субтитров`,
      "9:16 · 1:1 · 16:9",
      "русский и английский",
    ],
    b: [
      "лицо всегда в кадре",
      "хук на первые 3 секунды",
      "«вжух» на склейках",
      "обложка с хуком",
      "двое в кадре → экран пополам",
      "1 видео в день бесплатно",
      "прямо в браузере",
    ],
  },

  intro: {
    label: "Ролик: длинное видео режется на три вертикальных рилса с субтитрами",
    note: "10 секунд — и понятно, что делает Clipzy",
    aside: "без звука, чтобы не пугать",
  },

  manual: {
    title: "а руками было бы так:",
    steps: [
      "расшифровать час разговора",
      "найти, что вообще резать",
      "вырезать «э-⁠э» и паузы",
      "перекадрировать под 9:16",
      "расставить субтитры по словам",
      "подложить звуки",
    ],
    tail: "…и так с каждым клипом",
  },

  beforeAfter: {
    title: "Было → стало",
    mark: "стало",
    lead: "Слева — запись подкаста как есть. Справа — рилс, который Clipzy сделал из неё сам: кадр на лице, субтитры, заголовок.",
    before: "ДО · эфир 16:9",
    after: "ПОСЛЕ · рилс 9:16",
    hint: "← тяните →",
    aria: "Сравнить: до и после",
  },
  example: {
    title: "Вот как это выглядит",
    mark: "выглядит",
    lead: "Обычная запись подкаста: широкий кадр, две ведущие за столом. Руками никто ничего не монтировал. Жёлтая рамка — кадр, который выбрал движок.",
    watch: "на 9-й секунде рамка переедет сама",
    cropTag: "кадр 9:16",
    face: "лицо",
    sourceAlt: "Исходное видео: широкий кадр, две ведущие за столом",
    before: "было: подкаст, 16:9",
    reelLabel: "Готовый рилс из этого подкаста",
    after: "стало: рилс 9:16, 13 сек",
    checks: [
      "вырезал вертикальный кадр вокруг лица",
      "сам перевёл кадр на вторую ведущую",
      "подсветил слова по одному, с плавным наездом",
      "поставил водяной знак Clipzy в углу (так во Free)",
    ],
    footnote:
      "Для примеров взяли бесплатные ролики с Pexels. Звука в них нет, поэтому текст субтитров написали сами.",
  },

  letter: {
    title: "Почему Clipzy",
    paragraphs: [
      "Знакомо: записали отличный эфир на час, а в соцсети из него не ушло ни одного ролика. Потому что нарезать, подписать и подогнать под вертикаль — это вечер на каждый клип.",
      "Clipzy забирает скучную часть. Монтажёра он не заменит, но время на идеи оставит.",
      "Сервис молодой. Если что-то работает криво, напишите — я читаю каждое сообщение.",
    ],
    signature: "автор Clipzy",
    cta: "Написать в Telegram",
  },

  features: {
    title: "Что он умеет",
    mark: "умеет",
    swipe: "листайте вбок →",
    demos: {
      karaoke: { title: "Субтитры в такт голосу", text: "Каждое слово загорается ровно тогда, когда его произносят." },
      fillers: {
        title: "Вырезает «э-⁠э» и паузы",
        text: "«Ну», «типа», «как бы» и паузы длиннее 0,45 с уходят сами. Ролик плотнее, а смысл на месте.",
        label: "расшифровка",
        raw: [
          ["Ну,", true],
          ["э-э,", true],
          ["первые сто видео,", false],
          ["типа,", true],
          ["почти всегда плохие.", false],
        ] as [string, boolean][],
        clean: "Первые сто видео почти всегда плохие.",
        count: "−3 паразита",
        note: "это схема, а не запись",
      },
      hook: {
        title: "Находит сильные куски",
        text: "Берёт законченные мысли, а не обрывки, и пишет хук на первые 3 секунды — чтобы не пролистали.",
        plate: "Почему первые видео плохие",
        note: "настоящий хук из ролика наверху",
      },
      split: {
        title: "Двое в кадре? Пополам.",
        text: "Один сверху, другой снизу, субтитры на стыке. А если нужно — весь кадр на размытом фоне.",
        caption: ["и", "когда", "пошли", "просмотры?"],
        note: "на стоп-кадре, для наглядности",
      },
    },
    items: [
      ["Держит лицо в кадре", "Человек ходит — вертикальный кадр плавно едет за ним. В кадре двое — переключается на того, кто говорит."],
      [`${STYLE_COUNT} стилей и любой цвет`, "От строгого до «как у блогеров». Подсветку можно подогнать под ваш бренд."],
      ["Звук сам", "«Вжух» на склейке, «дзынь» на важном слове. Музыка стихает, когда говорят."],
      ["Перевод субтитров", "Русское видео с английскими субтитрами или наоборот. В такт речи."],
      ["9:16, 1:1 и 16:9", "Reels, Shorts, TikTok, VK Клипы, лента или YouTube — один клип в любом формате. И обложка с хуком."],
      ["Правится как документ", "Движок ослышался? Поправьте слово перед скачиванием — тайминг не собьётся."],
    ] as [string, string][],
  },

  styles: {
    title: "Потыкайте стили",
    mark: "стили",
  },

  pricing: {
    title: "Сколько стоит",
    mark: "стоит",
    lead: "Бесплатный план — сразу и без карты. Pro и Studio покупаются на 30 дней: оплата по СБП, без автосписаний.",
    // price — только сумма (её же берёт разметка для поисковиков), срок оплаты — отдельно в per
    plans: [
      {
        name: "Free",
        price: "0\u00a0₽",
        per: "",
        note: "1 видео в день до 20 минут, скачать 2 клипа из видео, водяной знак в углу",
        status: "работает сейчас",
        now: true,
        featured: false,
        perDay: "",
      },
      {
        name: "Pro",
        price: "990\u00a0₽",
        per: "/ 30\u00a0дней",
        note: "без водяного знака, видео до 30 минут, 300 минут в месяц, до 7 видео в день, все клипы",
        status: "можно купить",
        now: true,
        featured: true,
        perDay: "≈ 33 ₽ в день — меньше, чем чашка кофе",
      },
      {
        name: "Studio",
        price: "2\u00a0490\u00a0₽",
        per: "/ 30\u00a0дней",
        note: "без водяного знака, до 24 клипов из видео — все разом одним архивом, видео до 30 минут, 600 минут в месяц; стримы до 4 часов — 10 лучших моментов сами; ИИ-тексты — скоро",
        status: "можно купить",
        now: true,
        featured: false,
        perDay: "≈ 83 ₽ в день",
      },
    ],
    proNote: "если выкладываете часто",
    receipt: {
      head: "прайс · оплата по СБП",
      foot: ["попробовать можно без регистрации", "цены в рублях"],
      // штамп — про платные тарифы: разовая оплата за 30 дней, сам не продлевается
      stamp: ["доступ на", "30\u00a0дней", "без автосписаний"] as [string, string, string],
    },
    cta: "Начать бесплатно",
  },

  faq: {
    title: "Частые вопросы",
    mark: "вопросы",
    items: [
      ["Нужно что-то ставить?", "Нет. Всё работает в браузере — на компьютере и на телефоне."],
      ["А регистрация нужна?", "Чтобы попробовать — нет. Чтобы скачать клип — да, но она бесплатная и без карты."],
      [
        "Какие видео подходят?",
        "Любые, где говорит человек: эфиры, подкасты, интервью, кружки, вебинары. Файлом (MP4, MOV, WEBM) до 2\u00a0ГБ или ссылкой с VK Видео или Rutube (видео с YouTube — файлом: YouTube не даёт скачивать на серверы). Длина — до 20 минут во Free и до 30 минут в Pro и Studio.",
      ],
      [
        "Сколько ждать?",
        "Движок считает на обычном процессоре, так что расшифровка займёт несколько минут. Если сервер спал, ему нужно около минуты, чтобы проснуться.",
      ],
      [
        "Сколько видео можно нарезать?",
        "Без регистрации — одно, на пробу. Во Free — 1 видео в день, из каждого можно скачать 2 клипа, а из первого — все. В Pro — до 7 видео в день и 300 минут видео в месяц, в Studio — 600 минут в месяц, дневного лимита нет. Минуты считаются по длине загруженного видео; если обработать его не удалось, они вернутся. Месячный лимит обновляется 1-го числа по московскому времени.",
      ],
      [
        "Чем отличается от Opus Clip?",
        "Clipzy делали с прицелом на русскую речь: он её понимает, вырезает «э-⁠э», «ну» и «типа» и переводит субтитры с русского на английский и обратно.",
      ],
      [
        "Как платить?",
        "В рублях, по СБП — кнопка «Купить» в разделе цен. Pro и Studio действуют 30 дней: повторная покупка продлевает срок, а при переходе с Pro на Studio оставшиеся дни Pro зачтутся. Автосписаний нет: тариф сам не продлится. Платёжный сервис добавляет к цене комиссию за перевод — около 6%, точную сумму видно на странице оплаты до подтверждения.",
      ],
      [
        "А если передумаю?",
        "Напишите в поддержку: вернём деньги за неиспользованные дни за вычетом фактических расходов — тем же способом, которым вы платили.",
      ],
      ["Кому принадлежат видео?", "Вам. Мы не показываем их другим людям и не учим на них нейросети."],
      // Где лежат данные — как в политике конфиденциальности (разделы 4–6, src/lib/legal.ts)
      [
        "Где обрабатываются мои видео?",
        "На нашем сервере в Германии (Vercel, Франкфурт). Звуковую дорожку для расшифровки получает Groq в США; если он недоступен, расшифровка идёт на том же сервере в Германии. Текст для перевода субтитров уходит в Google. Проект удаляется сам после 48 часов без открытия — или сразу, если удалить его в редакторе. Подробнее — в политике конфиденциальности.",
      ],
    ] as [string, string][],
  },

  final: {
    slate: [
      ["сцена", "ваш эфир"],
      ["дубль", "последний"],
      ["рилсов", "сколько найдём"],
    ] as [string, string][],
    title: "Есть запись, которая пылится?",
    text: "Киньте её в Clipzy — посмотрим, сколько рилсов в ней прячется.",
    cta: "Нарезать своё видео",
    note: "Попробовать — без регистрации и без карты",
  },

  playground: {
    // повторяет текст демо-рилса
    phrases: [
      ["Первые", "сто", "видео"],
      ["почти", "всегда", "плохие"],
      ["и", "это", "нормально"],
    ],
    videoLabel: "Пример: субтитры поверх видео",
    styleNote: "1. стиль",
    styleAria: "Стиль субтитров",
    colorNote: "2. цвет подсветки",
    colorAria: "Цвет подсветки",
    hint: "В готовом ролике то же самое, только слова подсвечиваются ровно в тот момент, когда их говорят.",
    autoHint: "листает сам, пока не ткнёте",
    surprise: "Удиви меня",
    cta: "Попробовать на своём видео",
  },

  waitlist: {
    emailLabel: "Электронная почта",
    placeholder: "you@mail.ru",
    submit: "Записаться",
    failed: "Не получилось, попробуйте ещё раз",
    already: "Эта почта уже в списке.",
    added: "Вы в списке. Напишем, когда откроем доступ.",
    badEmail: "Проверьте адрес почты",
    stamp: "в списке!",
  },
};

const en: typeof ru = {
  logoHome: "Clipzy home",
  navMain: "Main navigation",
  navFooter: "Footer navigation",
  nav: {
    example: "Example",
    features: "Features",
    pricing: "Pricing",
    faq: "FAQ",
  },
  menu: {
    open: "Open menu",
    close: "Close menu",
    toc: "contents",
    lang: "Language",
  },
  skip: "Skip to content",
  tryIt: "Try it",
  tryItLong: "Try it free",
  editor: "Editor",
  reelSuffix: "-en",
  seoNote: "This page is in Russian only. The main page and the editor are available in English.",

  hero: {
    badge: "first video: every clip free",
    title: "Turns your streams into reels.",
    titleMarker: "On its own.",
    aside: "okay, almost: you might tweak the hook",
    lead: "Drop in a stream, a podcast or an interview. Clipzy finds the strong moments, cuts the “um”s and dead air, adds captions that follow the voice, and hands you vertical clips.",
    cta: "Clip your own video",
    ctaSecondary: "See an example first",
    trust: ["Try it without signing up", "Right in your browser", "A file, or a VK Video / Rutube link"],
    reel1Label: "Example reel: “Beat” style with a hook",
    reel3Label: "Example reel: “Stickers” style",
    slate1: "“Beat” style + hook · 9:16",
    slate3: "“Stickers” style · 9:16",
    reelsNote: "not mockups: the Clipzy engine made these",
  },

  tape: {
    a: [
      "stream → reels",
      "podcast → 9:16",
      "interview → shorts",
      "“um” → trash",
      `${STYLE_COUNT} caption styles`,
      "9:16 · 1:1 · 16:9",
      "Russian & English",
    ],
    b: [
      "face stays in frame",
      "a hook for the first 3 seconds",
      "whoosh on every cut",
      "a cover with the hook",
      "two people → split screen",
      "1 free video a day",
      "right in your browser",
    ],
  },

  intro: {
    label: "Video: a long recording gets cut into three vertical reels with captions",
    note: "10 seconds, and you get what Clipzy does",
    aside: "muted, so it won't startle you",
  },

  manual: {
    title: "and by hand, it'd go like this:",
    steps: [
      "transcribe an hour of talk",
      "find what's worth cutting",
      "cut the “um”s and pauses",
      "reframe for 9:16",
      "time the captions word by word",
      "add sound effects",
    ],
    tail: "…for every single clip",
  },

  beforeAfter: {
    title: "Before → after",
    mark: "after",
    lead: "Left: the podcast recording as it is. Right: the reel Clipzy made from it on its own — face in frame, captions, a hook.",
    before: "BEFORE · 16:9 stream",
    after: "AFTER · 9:16 reel",
    hint: "← drag →",
    aria: "Compare before and after",
  },
  example: {
    title: "Here's what it looks like",
    mark: "looks like",
    lead: "A plain podcast recording: wide shot, two hosts at a table. Nobody edited a thing by hand. The yellow frame is the crop the engine picked.",
    watch: "at 0:09 the frame jumps on its own",
    cropTag: "9:16 crop",
    face: "face",
    sourceAlt: "Source video: wide shot, two hosts at a table",
    before: "before: podcast, 16:9",
    reelLabel: "The finished reel cut from this podcast",
    after: "after: 9:16 reel, 13 sec",
    checks: [
      "cropped a vertical frame around the face",
      "switched to the second host by itself",
      "lit up the words one by one, with a slow push-in",
      "put a Clipzy watermark in the corner (that's the Free plan)",
    ],
    footnote:
      "The examples use free stock clips from Pexels. They have no audio, so we wrote the caption text ourselves.",
  },

  letter: {
    title: "Why Clipzy",
    paragraphs: [
      "You know how it goes: you record a great hour-long stream, and not a single clip makes it to social. Because cutting, captioning and reframing for vertical eats an evening per clip.",
      "Clipzy takes the boring part. It won't replace an editor, but it'll leave you time for ideas.",
      "It's a young service. If something works weird, write to me. I read every message.",
    ],
    signature: "— the person behind Clipzy",
    cta: "Message me on Telegram",
  },

  features: {
    title: "What it does",
    mark: "does",
    swipe: "swipe sideways →",
    demos: {
      karaoke: { title: "Captions that keep time", text: "Every word lights up right as it's spoken." },
      fillers: {
        title: "Cuts the “um”s and pauses",
        text: "“Um”, “uh”, “you know” and any pause over 0.45 s just go. Tighter clip, same point.",
        label: "transcript",
        raw: [
          ["Um,", true],
          ["uh,", true],
          ["your first hundred videos are,", false],
          ["you know,", true],
          ["almost always bad.", false],
        ],
        clean: "Your first hundred videos are almost always bad.",
        count: "−3 fillers",
        note: "a diagram, not a recording",
      },
      hook: {
        title: "Finds the strong moments",
        text: "Complete thoughts, not scraps. Plus a hook for the first 3 seconds, so nobody scrolls past.",
        plate: "Why your first videos are bad",
        note: "the real hook from the reel up top",
      },
      split: {
        title: "Two people in frame? Split it.",
        text: "One on top, one below, captions where they meet. Or the whole shot on a blurred background.",
        caption: ["so", "when", "did", "the", "views", "come?"],
        note: "shown on a still, for clarity",
      },
    },
    items: [
      ["Keeps the face in frame", "Someone walks around, the vertical frame glides after them. Two people? It switches to whoever's talking."],
      [`${STYLE_COUNT} styles, any color`, "From clean and serious to full-on creator vibes. Match the highlight to your brand."],
      ["Sound, handled", "A whoosh on each cut, a ding on the key word. Music ducks when someone talks."],
      ["Caption translation", "Russian video with English captions, or the other way round. Still in sync with the speech."],
      ["9:16, 1:1 and 16:9", "Reels, Shorts, TikTok, your feed or YouTube: one clip, any shape. Plus a cover with the hook."],
      ["Edit it like a doc", "Misheard a word? Fix it before you download. The timing stays put."],
    ],
  },

  styles: {
    title: "Go on, poke the styles",
    mark: "poke",
  },

  pricing: {
    title: "What it'll cost",
    mark: "cost",
    lead: "The free plan works right away, no card. Pro and Studio are 30-day passes paid in rubles via SBP, with no auto-renewal.",
    // оплата только в рублях по СБП — и в английской версии цены в рублях
    plans: [
      {
        name: "Free",
        price: "0\u00a0₽",
        per: "",
        note: "1 video a day up to 20 minutes, download 2 clips per video, watermark in the corner",
        status: "live now",
        now: true,
        featured: false,
        perDay: "",
      },
      {
        name: "Pro",
        price: "990\u00a0₽",
        per: "/ 30\u00a0days",
        note: "no watermark, videos up to 30 minutes, 300 minutes a month, up to 7 videos a day, every clip",
        status: "available now",
        now: true,
        featured: true,
        perDay: "≈ 33 ₽ a day — less than a cup of coffee",
      },
      {
        name: "Studio",
        price: "2\u00a0490\u00a0₽",
        per: "/ 30\u00a0days",
        note: "no watermark, up to 24 clips per video — download them all as one archive, videos up to 30 minutes, 600 minutes a month, streams up to 4 hours cut into the 10 best moments automatically; AI-written post text for each clip coming soon",
        status: "available now",
        now: true,
        featured: false,
        perDay: "≈ 83 ₽ a day",
      },
    ],
    proNote: "if you post a lot",
    receipt: {
      head: "price list · paid via SBP",
      foot: ["try it with no sign-up", "prices in rubles"],
      stamp: ["access for", "30\u00a0days", "no auto-renewal"],
    },
    cta: "Start for free",
  },

  faq: {
    title: "Questions people ask",
    mark: "ask",
    items: [
      ["Do I need to install anything?", "Nope. It all runs in the browser, on your computer or your phone."],
      ["Do I need an account?", "Not to try it. To download a clip, yes, but it's free and there's no card involved."],
      [
        "What kind of videos work?",
        "Anything with someone talking: streams, podcasts, interviews, talking-head clips, webinars. As a file (MP4, MOV, WEBM) up to 2\u00a0GB, or a VK Video or Rutube link (YouTube videos as a file: YouTube blocks server downloads). Length: up to 20 minutes on Free, up to 30 minutes on Pro and Studio.",
      ],
      [
        "How long does it take?",
        "The engine runs on a regular CPU, so transcription takes a few minutes. If the server was asleep, give it about a minute to wake up.",
      ],
      [
        "How many videos can I clip?",
        "One to try without an account. On Free, 1 video a day, and you can download 2 clips from each, or every clip from your first one. Pro gives you up to 7 videos a day and 300 minutes of video a month; Studio gives you 600 minutes a month with no daily cap. Minutes count by the length of the uploaded video; if we couldn't process it, you get them back. The monthly allowance resets on the 1st, Moscow time.",
      ],
      [
        "How is it different from Opus Clip?",
        "It's built for Russian as well as English: it understands both, cuts filler words in both, and translates captions from one to the other.",
      ],
      [
        "How do I pay?",
        "In rubles via SBP — the \"Buy\" button in the pricing section. Pro and Studio last 30 days: buying the same plan again extends it, and if you move from Pro to Studio, your remaining Pro days carry over. No automatic charges: nothing renews by itself. The payment service adds a transfer fee of about 6% — the exact total is shown on the payment page before you confirm.",
      ],
      [
        "What if I change my mind?",
        "Write to support: we'll refund the unused days minus the costs we've actually incurred, back the same way you paid.",
      ],
      ["Who owns my videos?", "You do. We don't show them to other people and we don't train AI on them."],
      [
        "Where are my videos processed?",
        "On our server in Germany (Vercel, Frankfurt). The audio track goes to Groq in the USA for transcription; if Groq is unavailable, transcription runs on the same server in Germany. Caption text you translate goes to Google. A project deletes itself after 48 hours without being opened, or right away if you delete it in the editor. Details are in the privacy policy.",
      ],
    ],
  },

  final: {
    slate: [
      ["scene", "your stream"],
      ["take", "final"],
      ["reels", "as many as we find"],
    ],
    title: "Got a recording gathering dust?",
    text: "Toss it into Clipzy and let's see how many reels are hiding in there.",
    cta: "Clip your own video",
    note: "Try it with no sign-up and no card",
  },

  playground: {
    phrases: [
      ["First", "hundred", "videos"],
      ["almost", "always", "bad"],
      ["and", "that's", "fine"],
    ],
    videoLabel: "Example: captions over a video",
    styleNote: "1. style",
    styleAria: "Caption style",
    colorNote: "2. highlight color",
    colorAria: "Highlight color",
    hint: "The finished clip looks just like this, except each word lights up the moment it's spoken.",
    autoHint: "flipping by itself until you tap",
    surprise: "Surprise me",
    cta: "Try it on your own video",
  },

  waitlist: {
    emailLabel: "Email",
    placeholder: "you@example.com",
    submit: "Join",
    failed: "That didn't work, please try again",
    already: "This email is already on the list.",
    added: "You're on the list. We'll email you when access opens.",
    badEmail: "Please check the email address",
    stamp: "you're in!",
  },
};

const landing: Dict<typeof ru> = { ru, en };
export default landing;
