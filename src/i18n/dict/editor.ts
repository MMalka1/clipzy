import type { Dict } from "../config";

type Note = { title: string; text: string };

/** Названия платных тарифов в текстах лимитов (план приходит от движка: pro, studio…) */
const PLAN_NAMES: Record<string, string> = { pro: "Pro", studio: "Studio", creator: "Creator" };
const planName = (plan: string) => PLAN_NAMES[plan] ?? plan;
/** 1 клип, 2 клипа, 5 клипов, 11 клипов, 21 клип */
const clipsWord = (n: number) =>
  n % 10 === 1 && n % 100 !== 11 ? "клип" : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? "клипа" : "клипов";

/** Тексты редактора (/app): загрузка, обработка, монтажный стол, экспорт. */
const ru = {
  metaTitle: "Редактор — Clipzy",
  dateLocale: "ru-RU",

  // Экран загрузки
  newProject: "Новый проект",
  newProjectMark: "проект",
  newProjectHint: "Видео, где говорит человек: подкаст, эфир, интервью, вебинар.",
  // Стартовый экран на бумаге: заявка на монтаж (карточка-пропуск), картотека проектов
  requestHead: "Заявка на монтаж · Clipzy",
  requestStub: "Монтажная Clipzy",
  requestStubSmall: "режет рилсы сама",
  chooseFile: "Выбрать видео",
  myProjects: "Мои проекты",
  projectHead: (date: string) => `Проект · ${date}`,
  openProject: "открыть →",
  sheetHead: "Монтажный лист",
  engineOffTitle: "Движок обработки не запущен",
  engineOffPublicTitle: "Обработка видео временно недоступна",
  engineOffPublicText: "Сервер обработки сейчас выключен. Загляните чуть позже.",
  engineOffOpen: "Откройте папку",
  engineOffRun: "и запустите",
  engineOffTail: ". Он расшифровывает речь и собирает рилсы на вашей видеокарте.",
  checkAgain: "Проверить снова",
  dropVideo: "Перетащите видео или выберите файл",
  dropFormats: "MP4 · MOV · WEBM · до 4 ГБ",
  dropFormatsMax: (min: number) => `MP4 · MOV · WEBM · до 2 ГБ и ${min} минут`,
  minutesLeft: (left: number, cap: number, date: string) => `Осталось ${left} из ${cap} минут до ${date}`,
  orPasteLink: "или вставьте ссылку",
  linkLabel: "Ссылка на видео",
  linkPlaceholder: "vkvideo.ru/video-… · rutube.ru/video/…",
  linkSubmit: "Нарезать",
  linkRights: "Это моё видео, или у меня есть права его использовать",
  uploadConsent: ["Загружая видео, вы соглашаетесь на его обработку, в том числе на серверах в Германии и США — ", "политика конфиденциальности", "."],
  recentProjects: "Недавние проекты",
  clipsCount: (n: number) => `${n} ${clipsWord(n)}`,
  deleteProjectAria: (name: string) => `Удалить проект ${name}`,
  deleteProject: "Удалить проект",
  deleteConfirm: (name: string) => `Удалить проект «${name}»? Исходник и готовые клипы удалятся с диска.`,

  // Ошибки
  errNotVideo: "Нужен видеофайл: MP4, MOV или WEBM.",
  errUpload: "Не удалось загрузить файл",
  errLinkFormat: "Вставьте ссылку на видео целиком, начиная с https://",
  errLinkRights: "Отметьте, что это ваше видео или у вас есть права на него.",
  errLinkAdd: "Не удалось добавить видео по ссылке",
  errLinkYoutube: "YouTube не даёт скачивать видео на сервер. Скачайте видео себе и загрузите файлом — или вставьте ссылку с VK Видео или Rutube.",
  errOpen: "Не удалось открыть проект",
  errDelete: "Не удалось удалить проект",
  errProcessing: "Ошибка обработки",
  errTranslate: "Не удалось перевести",
  errGeneric: "Ошибка",
  authToExport: "Зарегистрируйтесь бесплатно, чтобы скачать клип. Проект и настройки сохранятся.",

  // Лимиты тарифа — проверяем до загрузки (те же правила, что в движке)
  limitTitle: "Лимит тарифа",
  limitDay: (plan: string, cap: number, hours: number | null) =>
    plan === "guest"
      ? "Без регистрации — одно видео. Зарегистрируйтесь — это бесплатно: новое видео каждый день."
      : (plan === "free" ? `Во Free — ${cap} видео в сутки.` : `В ${planName(plan)} — до ${cap} видео в сутки.`) +
        (hours ? ` Следующее — через ${hours} ч.` : "") +
        (plan === "free"
          ? " В Pro — до 7 видео в день, до 30 минут каждое и без водяного знака."
          : plan === "pro"
            ? " Без дневного лимита — в Studio."
            : ""),
  limitMonth: (plan: string, cap: number, left: number, video: number | null, date: string) =>
    `В ${planName(plan)} — ${cap} минут видео в месяц, осталось ${left} мин` +
    (video ? `, а это видео идёт ${video} мин` : "") +
    `. Лимит обновится ${date}.` +
    (plan === "pro" ? " В Studio — 600 минут в месяц." : left > 0 ? " Загрузите кусок покороче." : ""),
  limitLength: (plan: string, max: number) =>
    plan === "free" || plan === "guest"
      ? `Видео длиннее ${max} минут. Во Free — до ${max} минут, в Pro и Studio — до 30.`
      : `Видео длиннее ${max} минут. Загрузите кусок покороче.`,

  // Обработка
  processing: (pct: number) => `Обработка · ${pct}%`,
  stages: {
    upload: "Загрузка файла",
    download: "Скачивание по ссылке",
    audio: "Извлечение звука",
    transcribe: "Расшифровка речи",
    highlights: "Поиск лучших моментов",
    face: "Слежение за лицом",
  },
  slowHint: "Первый запуск дольше: скачивается модель распознавания (~1,6 ГБ). Дальше будет быстро.",

  // Редактор
  home: "На главную",
  newVideo: "Новое видео",
  saving: "Сохраняю…",
  saved: "Сохранено",
  saveError: "Не сохранилось — повторю",
  savedHint: "Все правки проекта сохраняются сами: откройте его позже или с другого устройства — всё будет на месте",
  saveErrorHint: "Нет связи с сервером. Правки уже в этом браузере — отправлю, как только связь вернётся",
  savedHintGuest: "Правки сохраняются сами — в этом браузере. Войдите, чтобы открыть проект и с другого устройства",
  conflict: "Этот проект изменили в другой вкладке или на другом устройстве.",
  conflictTheirs: "Открыть ту версию",
  conflictMine: "Оставить мою",
  openingProject: "Открываю проект…",
  errRestore: "Не удалось загрузить правки проекта. Проверьте связь и откройте его ещё раз",
  exportClip: "Экспорт клипа",
  cover: "Обложка",
  coverHint: "Кадр с текущего момента и хук крупно — для обложки Reels и Shorts",
  coverError: "Не удалось сделать обложку",
  authToCover: "Зарегистрируйтесь — это бесплатно — чтобы скачать обложку.",
  exportVideo: "Экспорт ролика",
  speechNotes: {
    no_audio: {
      title: "В видео нет звука",
      text: "Субтитры делать не из чего. Можно собрать рилс с музыкой, эффектами и кадром 9:16 — или загрузить видео со звуком.",
    },
    no_speech: {
      title: "Речь не найдена",
      text: "В видео нет разборчивой речи: музыка, шум или слишком тихий голос. Субтитров не будет — рилс можно собрать с музыкой и эффектами.",
    },
    unclear: {
      title: "Речь распознана неуверенно",
      text: "Возможно, шумный фон или несколько голосов сразу. Проверьте текст во вкладке «Текст» — сомнительные слова отмечены.",
    },
  } as Record<string, Note>,
  hide: "Скрыть",
  clipsAndText: "Клипы и текст",
  preview: "Превью",
  settings: "Настройки",
  tabClips: (n: number) => `Клипы · ${n}`,
  tabText: "Текст",
  // Вкладка с настройками стиля — есть только на телефоне (на широком экране они справа)
  tabStyle: "Стиль",
  sec: "с",
  hookScore: "Сила хука",
  wholeVideo: "Весь ролик целиком",
  noClipsNoSpeech:
    "Клипов нет: речь не найдена. Выберите «Весь ролик целиком» — субтитров не будет, но музыка, кадр 9:16 и эффекты сработают.",
  noClipsShort: "Ролик короткий — он целиком и есть клип.",
  jumpTo: (time: string) => `Перейти к ${time}`,
  phraseText: (time: string) => `Текст фразы ${time}`,
  checkWords: "проверьте:",
  willCut: "вырежем:",
  langOriginal: (code: string) => `Оригинал · ${code}`,
  langRu: "Русский",
  langEn: "English",
  pause: "Пауза",
  play: "Воспроизвести",
  cutBadge: (sec: string) => `вырезано −${sec} с`,
  spaceHint: "Пробел — play/pause",
  // Телефон: монтаж на весь экран — превью, таймлайн и кнопки всегда на виду
  focusEnter: "Монтаж",
  focusEnterHint: "Монтаж на весь экран: превью, таймлайн и кнопки всегда на виду",
  focusDone: "Готово",
  stepBack: "Назад на 0,1 с",
  stepFwd: "Вперёд на 0,1 с",
  playhead: "Позиция воспроизведения",

  // Экспорт
  exportTitle: "Экспорт",
  rendering: "Собираю рилс…",
  done: "Готово",
  failed: "Не получилось",
  close: "Закрыть",
  renderSpec: "Субтитры, кроп, зум и звук · 1080×1920",
  downloadMp4: (sec: string) => `Скачать MP4 · ${sec} с`,
  retry: "Попробовать ещё раз",

  // Статус движка
  engineChecking: "проверка",
  engineOnline: "движок онлайн",
  engineOffline: "движок офлайн",
  engineInstalling: "установка",
  engineStarting: "запуск",
  engineAsleep: "движок спит",

  // Движок на бесплатном сервере (Vercel Sandbox): просыпается по запросу
  wakeInstallTitle: "Первый запуск: ставим движок на сервер",
  wakeInstallText: "Это 5–10 минут и только один раз. Страницу можно не обновлять — всё продолжится само.",
  wakeSteps: {
    system: "Системные программы (FFmpeg)",
    python: "Python",
    packages: "Библиотеки обработки видео",
    model: "Модель распознавания речи (~1,6 ГБ)",
  } as Record<string, string>,
  wakeStartTitle: "Будим движок",
  wakeStartText: "Сервер спит, пока им никто не пользуется. Обычно просыпается меньше чем за минуту.",
  quotaTitle: "Обработка видео на паузе",
  quotaText: "Сервер обработки упёрся в лимит мощностей и сейчас не запускается. Попробуйте позже или напишите в поддержку.",
  setupFailedTitle: "Движок не запустился",
  setupFailedText: "Попробуйте ещё раз. Если не поможет — напишите нам в поддержку.",
  retrySetup: "Попробовать снова",
  unlockAll: "Все клипы — Pro",
  freeCounter: (n: number, limit: number) => `Free: скачано ${n} из ${limit} клипов этого видео`,
  trialNote: "Первое видео — все клипы открыты",
  paywallTitle: (limit: number) => `Во Free — ${limit} клипа из видео`,
  paywallText: (left: number) => `Вы уже скачали свои бесплатные клипы. Остальные ${left} — и все следующие, без водяного знака — в Pro.`,
  slowHintCpu: "Сервер считает на процессоре: расшифровка займёт несколько минут.",
  showRecent: "Мои проекты",
  errEngineLost: "Сервер обработки не отвечает. Попробуйте ещё раз через минуту.",
  errRenderLost: "Сервер перезапустился, и экспорт прервался. Запустите его ещё раз.",

  // «Скачать все»: клипы собираются по очереди и скачиваются одним ZIP (Studio)
  exportAll: "Скачать все",
  exportAllHint: (n: number) => `Все ${n} ${clipsWord(n)} одним ZIP-архивом`,
  allBusy: (i: number, n: number) => `Собираю клип ${i} из ${n}…`,
  allDone: (n: number) => `Готово: ${n} ${clipsWord(n)}`,
  allPartial: (ok: number, n: number) => `Собрано ${ok} из ${n}`,
  allStopped: "Остановлено",
  allStopping: "Останавливаю — доделываю текущий клип…",
  allNote: "Клипы собираются по очереди, с текущими настройками редактора. Не закрывайте вкладку.",
  allStop: "Остановить",
  allWaiting: "В очереди",
  allContinue: (n: number) => `Собрать оставшиеся · ${n}`,
  allZip: (n: number) => `Скачать ZIP · ${n} ${clipsWord(n)}`,
  allZipBusy: "Готовлю архив…",
  allZipHint: "Один ZIP-архив — откроется и на телефоне, и на компьютере.",
  allPaywallTitle: "Все клипы одним архивом — в Studio",
  allPaywallText: "В Studio все клипы из видео соберутся по очереди и скачаются одним ZIP-архивом. До 24 клипов из видео, без водяного знака.",
  authToAll: "Скачать все клипы одним архивом можно в Studio. Войдите в аккаунт Studio или зарегистрируйтесь — проект сохранится.",

  // Стрим (Studio): 10 моментов из записи стрима, вебка сверху, игра снизу
  modeLabel: "Что нарезаем",
  modeVideo: "Видео",
  modeStream: "Стрим",
  streamHint:
    "Запись стрима до 4 часов → 10 лучших моментов вертикальными клипами: вебка сверху, игра снизу, субтитры и хук. Ссылкой с Twitch или VK — быстрее, чем файлом.",
  streamMinutes: "В минуты месяца идёт четверть длины стрима: 4 часа — 60 минут.",
  streamAuto: "Сразу собрать все клипы в ZIP-архив",
  streamDropFormats: "MP4 · MOV · WEBM · запись стрима до 4 часов",
  streamLinkPlaceholder: "twitch.tv/videos/… · vkvideo.ru/video-…",
  streamPaywallTitle: "Клипы из стримов — в Studio",
  streamPaywallText:
    "Загрузите запись стрима до 4 часов — Clipzy сам найдёт 10 лучших моментов и соберёт вертикальные клипы: вебка сверху, игра снизу, субтитры и хук.",
  streamStages: { highlights: "Поиск 10 лучших моментов", face: "Поиск вебки" },
  streamWait: "Стрим на несколько часов обрабатывается дольше обычного видео — до 15 минут. Не закрывайте вкладку.",
  streamQueue: "Облачное распознавание речи сейчас занято — ждём очередь. Распознанное сохраняется, делать ничего не нужно.",
  streamRetry: "Повторить",
  streamTooLong: "Стрим длиннее 4 часов. Загрузите кусок покороче.",
  streamBadge: "Стрим",
};

const en: typeof ru = {
  metaTitle: "Editor — Clipzy",
  dateLocale: "en-US",

  newProject: "New project",
  newProjectMark: "project",
  newProjectHint: "Any video of someone talking: podcast, stream, interview, webinar.",
  requestHead: "Edit request · Clipzy",
  requestStub: "Clipzy edit room",
  requestStubSmall: "cuts the reels itself",
  chooseFile: "Choose a video",
  myProjects: "My projects",
  projectHead: (date: string) => `Project · ${date}`,
  openProject: "open →",
  sheetHead: "Edit sheet",
  engineOffTitle: "The processing engine isn't running",
  engineOffPublicTitle: "Video processing is temporarily unavailable",
  engineOffPublicText: "The processing server is off right now. Check back a bit later.",
  engineOffOpen: "Open the",
  engineOffRun: "folder and run",
  engineOffTail: ". It transcribes speech and renders reels on your GPU.",
  checkAgain: "Check again",
  dropVideo: "Drop a video here or choose a file",
  dropFormats: "MP4 · MOV · WEBM · up to 4 GB",
  dropFormatsMax: (min: number) => `MP4 · MOV · WEBM · up to 2 GB and ${min} minutes`,
  minutesLeft: (left: number, cap: number, date: string) => `${left} of ${cap} minutes left until ${date}`,
  orPasteLink: "or paste a link",
  linkLabel: "Video link",
  linkPlaceholder: "vkvideo.ru/video-… · rutube.ru/video/…",
  linkSubmit: "Get clips",
  linkRights: "This is my video, or I have the rights to use it",
  uploadConsent: ["By uploading a video, you agree to its processing, including on servers in Germany and the USA — see the ", "Privacy Policy", "."],
  recentProjects: "Recent projects",
  clipsCount: (n: number) => `${n} ${n === 1 ? "clip" : "clips"}`,
  deleteProjectAria: (name: string) => `Delete project ${name}`,
  deleteProject: "Delete project",
  deleteConfirm: (name: string) =>
    `Delete project “${name}”? The source video and exported clips will be removed from disk.`,

  errNotVideo: "Please choose a video file: MP4, MOV or WEBM.",
  errUpload: "Couldn't upload the file",
  errLinkFormat: "Paste the full video link, starting with https://",
  errLinkRights: "Confirm that this is your video or that you have the rights to use it.",
  errLinkAdd: "Couldn't add the video from this link",
  errLinkYoutube: "YouTube won't let servers download videos. Download it yourself and upload the file — or paste a VK Video or Rutube link.",
  errOpen: "Couldn't open the project",
  errDelete: "Couldn't delete the project",
  errProcessing: "Processing failed",
  errTranslate: "Translation failed",
  errGeneric: "Something went wrong",
  authToExport: "Sign up for free to download your clip. Your project and settings will be saved.",

  limitTitle: "Plan limit",
  limitDay: (plan: string, cap: number, hours: number | null) =>
    plan === "guest"
      ? "Without an account you get one video. Sign up — it's free — for a new video every day."
      : (plan === "free"
          ? `Free includes ${cap} video per day.`
          : `${planName(plan)} includes up to ${cap} videos per day.`) +
        (hours ? ` The next one in ${hours} h.` : "") +
        (plan === "free"
          ? " Pro gives you up to 7 videos a day, up to 30 minutes each, with no watermark."
          : plan === "pro"
            ? " Studio has no daily limit."
            : ""),
  limitMonth: (plan: string, cap: number, left: number, video: number | null, date: string) =>
    `${planName(plan)} includes ${cap} minutes of video per month; you have ${left} min left` +
    (video ? ` and this video runs ${video} min` : "") +
    `. The limit resets on ${date}.` +
    (plan === "pro" ? " Studio gives you 600 minutes a month." : left > 0 ? " Upload a shorter part." : ""),
  limitLength: (plan: string, max: number) =>
    plan === "free" || plan === "guest"
      ? `The video is longer than ${max} minutes. Free allows up to ${max} minutes, Pro and Studio up to 30.`
      : `The video is longer than ${max} minutes. Upload a shorter part.`,

  processing: (pct: number) => `Processing · ${pct}%`,
  stages: {
    upload: "Uploading file",
    download: "Downloading from link",
    audio: "Extracting audio",
    transcribe: "Transcribing speech",
    highlights: "Finding the best moments",
    face: "Tracking faces",
  },
  slowHint: "The first run takes longer: downloading the speech recognition model (~1.6 GB). After that it's fast.",

  home: "Home",
  newVideo: "New video",
  saving: "Saving…",
  saved: "Saved",
  saveError: "Not saved — will retry",
  savedHint: "Every edit is saved automatically: open the project later or on another device and it will all be there",
  saveErrorHint: "Can't reach the server. Your edits are kept in this browser and will be sent once the connection is back",
  savedHintGuest: "Edits are saved automatically in this browser. Sign in to open the project on other devices too",
  conflict: "This project was changed in another tab or on another device.",
  conflictTheirs: "Open that version",
  conflictMine: "Keep mine",
  openingProject: "Opening the project…",
  errRestore: "Couldn't load the project's edits. Check your connection and open it again",
  exportClip: "Export clip",
  cover: "Cover",
  coverHint: "The current frame with your hook in big letters — a cover for Reels and Shorts",
  coverError: "Couldn't make the cover",
  authToCover: "Sign up — it's free — to download the cover.",
  exportVideo: "Export video",
  speechNotes: {
    no_audio: {
      title: "This video has no sound",
      text: "There's nothing to caption. You can still make a 9:16 reel with music and effects — or upload a video with sound.",
    },
    no_speech: {
      title: "No speech found",
      text: "There's no clear speech in this video: just music, noise or a voice that's too quiet. There won't be captions, but you can still make a reel with music and effects.",
    },
    unclear: {
      title: "Speech recognized with low confidence",
      text: "There may be background noise or several people talking at once. Check the Text tab — uncertain words are marked.",
    },
  },
  hide: "Dismiss",
  clipsAndText: "Clips and text",
  preview: "Preview",
  settings: "Settings",
  tabClips: (n: number) => `Clips · ${n}`,
  tabText: "Text",
  tabStyle: "Style",
  sec: "s",
  hookScore: "Hook strength",
  wholeVideo: "Whole video",
  noClipsNoSpeech:
    "No clips: no speech found. Choose “Whole video” — there won't be captions, but music, 9:16 framing and effects still work.",
  noClipsShort: "This video is short, so the whole thing is one clip.",
  jumpTo: (time: string) => `Jump to ${time}`,
  phraseText: (time: string) => `Phrase text at ${time}`,
  checkWords: "check:",
  willCut: "cutting:",
  langOriginal: (code: string) => `Original · ${code}`,
  langRu: "Russian",
  langEn: "English",
  pause: "Pause",
  play: "Play",
  cutBadge: (sec: string) => `cut −${sec} s`,
  spaceHint: "Space — play/pause",
  focusEnter: "Edit",
  focusEnterHint: "Full-screen editing: preview, timeline and buttons always in view",
  focusDone: "Done",
  stepBack: "Back 0.1 s",
  stepFwd: "Forward 0.1 s",
  playhead: "Playback position",

  exportTitle: "Export",
  rendering: "Rendering your reel…",
  done: "Done",
  failed: "Export failed",
  close: "Close",
  renderSpec: "Captions, crop, zoom and audio · 1080×1920",
  downloadMp4: (sec: string) => `Download MP4 · ${sec} s`,
  retry: "Try again",

  engineChecking: "checking",
  engineOnline: "engine online",
  engineOffline: "engine offline",
  engineInstalling: "installing",
  engineStarting: "starting",
  engineAsleep: "engine asleep",

  wakeInstallTitle: "First run: installing the engine on the server",
  wakeInstallText: "This takes 5–10 minutes and only happens once. No need to refresh — it will continue on its own.",
  wakeSteps: {
    system: "System tools (FFmpeg)",
    python: "Python",
    packages: "Video processing libraries",
    model: "Speech recognition model (~1.6 GB)",
  },
  wakeStartTitle: "Waking up the engine",
  wakeStartText: "The server sleeps while nobody uses it. It usually wakes up in under a minute.",
  quotaTitle: "Video processing is paused",
  quotaText: "Our processing server has hit its capacity limit and can't start right now. Try again later or contact support.",
  setupFailedTitle: "The engine didn't start",
  setupFailedText: "Try again. If that doesn't help, contact our support.",
  retrySetup: "Try again",
  unlockAll: "All clips — Pro",
  freeCounter: (n: number, limit: number) => `Free: ${n} of ${limit} clips from this video downloaded`,
  trialNote: "First video — every clip is unlocked",
  paywallTitle: (limit: number) => `Free includes ${limit} clips per video`,
  paywallText: (left: number) => `You've used your free clips. The other ${left} — and every clip after that, without the watermark — are in Pro.`,
  slowHintCpu: "The server runs on CPU: transcription will take a few minutes.",
  showRecent: "My projects",
  errEngineLost: "The processing server isn't responding. Try again in a minute.",
  errRenderLost: "The server restarted and the export was interrupted. Start it again.",

  exportAll: "Download all",
  exportAllHint: (n: number) => `All ${n} ${n === 1 ? "clip" : "clips"} in one ZIP archive`,
  allBusy: (i: number, n: number) => `Rendering clip ${i} of ${n}…`,
  allDone: (n: number) => `Done: ${n} ${n === 1 ? "clip" : "clips"}`,
  allPartial: (ok: number, n: number) => `${ok} of ${n} rendered`,
  allStopped: "Stopped",
  allStopping: "Stopping after the current clip…",
  allNote: "Clips render one after another with the editor's current settings. Keep this tab open.",
  allStop: "Stop",
  allWaiting: "Queued",
  allContinue: (n: number) => `Render ${n} more`,
  allZip: (n: number) => `Download ZIP · ${n} ${n === 1 ? "clip" : "clips"}`,
  allZipBusy: "Preparing the archive…",
  allZipHint: "One ZIP archive — opens on any phone or computer.",
  allPaywallTitle: "All clips in one archive — Studio",
  allPaywallText: "On Studio, every clip from the video renders one after another and downloads as a single ZIP. Up to 24 clips per video, no watermark.",
  authToAll: "Downloading all clips as one archive is part of Studio. Sign in to your Studio account or sign up — your project will be saved.",

  modeLabel: "What are we cutting",
  modeVideo: "Video",
  modeStream: "Stream",
  streamHint:
    "A stream recording up to 4 hours → the 10 best moments as vertical clips: webcam on top, game below, captions and a hook. A Twitch or VK link is faster than a file.",
  streamMinutes: "A stream counts as a quarter of its length toward your monthly minutes: 4 hours is 60 minutes.",
  streamAuto: "Render all clips into a ZIP right away",
  streamDropFormats: "MP4 · MOV · WEBM · stream recording up to 4 hours",
  streamLinkPlaceholder: "twitch.tv/videos/… · vkvideo.ru/video-…",
  streamPaywallTitle: "Stream clips — Studio",
  streamPaywallText:
    "Upload a stream recording up to 4 hours — Clipzy finds the 10 best moments and builds vertical clips: webcam on top, game below, captions and a hook.",
  streamStages: { highlights: "Finding the 10 best moments", face: "Finding the webcam" },
  streamWait: "A multi-hour stream takes longer than a regular video — up to 15 minutes. Keep this tab open.",
  streamQueue: "Cloud speech recognition is busy right now — waiting in line. Progress is saved, nothing to do.",
  streamRetry: "Retry",
  streamTooLong: "The stream is longer than 4 hours. Upload a shorter part.",
  streamBadge: "Stream",
};

const editor: Dict<typeof ru> = { ru, en };
export default editor;
