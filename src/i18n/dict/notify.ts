import type { Dict } from "../config";

/** Письма-напоминания (src/lib/notify.ts) и страница отписки */
const ru = {
  welcome: {
    subject: "Добро пожаловать в Clipzy",
    title: "Монтажная открыта",
    text: (name: string) =>
      `${name ? `${name}, привет!` : "Привет!"} Загрузите запись эфира, подкаста или интервью — Clipzy найдёт сильные куски, вырежет «э-э» и паузы, поставит субтитры в такт голосу и отдаст вертикальные рилсы.\n\nНа Free — 1 видео в день до 20 минут. Нужно больше — Pro: без водяного знака и до 7 видео в день.`,
    button: "Нарезать первое видео",
    preheader: "Первое видео — за пару минут, прямо в браузере",
  },
  expiry: {
    subject: (plan: string) => `${plan} заканчивается завтра`,
    title: (plan: string, date: string) => `${plan} действует до ${date}`,
    text: (plan: string) =>
      `Завтра закончится срок ${plan}. Потом аккаунт вернётся на Free: водяной знак в углу, 1 видео в день и 2 клипа из каждого видео.\n\nПродлить можно в профиле — оплата по СБП. Новый срок начнётся с конца текущего, ни один день не пропадёт.`,
    button: (plan: string) => `Продлить ${plan}`,
    note: "Не хотите продлевать — ничего делать не нужно: автосписаний нет.",
    preheader: "Продлите, чтобы не вернулся водяной знак",
  },
  clips: {
    subject: "Ваши клипы ждут",
    title: "Клипы готовы — а вы их ещё не скачали",
    text: "Clipzy нарезал ваше видео: клипы лежат в «Моих проектах». Откройте, поправьте хук или стиль, если хочется, и скачайте MP4 — готово для Reels, Shorts и VK Клипов.",
    button: "Открыть проекты",
    preheader: "Рилсы из вашего видео уже нарезаны",
  },
  unsub: {
    metaTitle: "Отписка — Clipzy",
    title: "Отписаться от напоминаний?",
    text: "Больше не будем писать про срок тарифа и готовые клипы. Коды для входа и сброса пароля всё равно будут приходить — без них в аккаунт не войти.",
    button: "Отписаться",
    done: "Готово, вы отписались",
    doneText: "Напоминаний больше не будет. Передумаете — подпишитесь обратно одной кнопкой.",
    back: "Подписаться обратно",
    backDone: "Вы снова подписаны на напоминания.",
    bad: "Ссылка для отписки не подходит — возможно, её обрезал почтовик. Напишите в поддержку, отпишем вручную.",
    home: "На главную",
    support: "Написать в поддержку",
  },
};

const en: typeof ru = {
  welcome: {
    subject: "Welcome to Clipzy",
    title: "The editing room is open",
    text: (name: string) =>
      `${name ? `Hi ${name}!` : "Hi!"} Upload a stream, podcast or interview recording — Clipzy finds the strong moments, cuts the "um"s and pauses, adds captions timed to the voice and hands you vertical reels.\n\nFree gives you 1 video a day up to 20 minutes. Need more? Pro has no watermark and up to 7 videos a day.`,
    button: "Cut my first video",
    preheader: "Your first video takes a couple of minutes, right in the browser",
  },
  expiry: {
    subject: (plan: string) => `Your ${plan} ends tomorrow`,
    title: (plan: string, date: string) => `${plan} is active until ${date}`,
    text: (plan: string) =>
      `Your ${plan} term ends tomorrow. After that the account goes back to Free: a watermark in the corner, 1 video a day and 2 clips from each video.\n\nYou can renew in your profile. The new term starts where the current one ends, so no days are lost.`,
    button: (plan: string) => `Renew ${plan}`,
    note: "Don't want to renew? Do nothing: there are no automatic charges.",
    preheader: "Renew to keep clips watermark-free",
  },
  clips: {
    subject: "Your clips are waiting",
    title: "Your clips are ready — but you haven't downloaded them",
    text: "Clipzy has cut your video: the clips are in My projects. Open them, tweak the hook or style if you like, and download the MP4 — ready for Reels, Shorts and TikTok.",
    button: "Open my projects",
    preheader: "Reels from your video are already cut",
  },
  unsub: {
    metaTitle: "Unsubscribe — Clipzy",
    title: "Unsubscribe from reminders?",
    text: "We'll stop writing about your plan term and ready clips. Sign-in and password reset codes will still arrive — you can't sign in without them.",
    button: "Unsubscribe",
    done: "Done, you're unsubscribed",
    doneText: "No more reminders. Changed your mind? Subscribe back in one click.",
    back: "Subscribe back",
    backDone: "You're subscribed to reminders again.",
    bad: "This unsubscribe link doesn't work — your email app may have cut it. Write to support and we'll unsubscribe you by hand.",
    home: "Home",
    support: "Contact support",
  },
};

const notify: Dict<typeof ru> = { ru, en };
export default notify;
