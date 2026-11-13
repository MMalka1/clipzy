/** Клиент движка Clipzy (Python, FastAPI). По умолчанию работает на этом же компьютере. */

import type { Segment } from "./captions";
import type { SfxKit, SfxStyle } from "./sfx";

/** Свой компьютер или сервер — постоянный адрес из NEXT_PUBLIC_ENGINE_URL.
 *  Режим sandbox — движок в Vercel Sandbox: адрес выдаёт /api/engine, когда будит машину. */
const FIXED_URL = process.env.NEXT_PUBLIC_ENGINE_URL?.replace(/\/+$/, "");
export const SANDBOX = process.env.NEXT_PUBLIC_ENGINE_MODE === "sandbox" && !FIXED_URL;
let ENGINE_URL = FIXED_URL ?? "http://localhost:8000";

export type Highlight = {
  id: number;
  start: number;
  end: number;
  title: string;
  score: number;
  faceX: number | null;
  faceY?: number | null;
  /** Три хука на выбор от нейросети — вопрос, факт, провокация (у старых проектов и эвристики — нет) */
  hooks?: string[];
};

export type HookIdea = { kind: "question" | "fact" | "provocation"; text: string };
export const HOOK_KINDS: HookIdea["kind"][] = ["question", "fact", "provocation"];

export type Phrase = Segment & { emoji?: string | null };

/** Монтажный ритм из движка (время исходника): планы, акценты и слова-метки для звуков. */
export type EditPlan = {
  v?: number;
  shots: { start: number; end: number; zoom: number }[];
  /** score/tag — сила и тип ключевого слова (num, money…): по ним выбирается звук наезда.
   *  label/at — «Кино»: крупная сумма («$30 000») и начало её слова */
  accents: { start: number; end: number; score?: number; tag?: string | null; label?: string; at?: number }[];
  /** «Кино»: кандидаты в чёрно-белую цитату (предложения; выбранные нейросетью — со score 3) */
  quotes?: { start: number; end: number; score: number }[];
  /** Слова для мемных звуков и «тиков» пунктов списка: kind — cash | fail | sparkle | scratch | bell | list */
  cues?: { t: number; end: number; kind: string; first: boolean }[];
  /** Сколько секунд хук на экране */
  hookEnd?: number;
};

// Те же константы, что в edit_plan.py
const PUSH = 0.035;
const ACCENT_ZOOM = 0.09;
const ACCENT_IN = 0.18;
const ACCENT_OUT = 0.4;

/** Зум в момент t — формула совпадает с zoom_expr в движке (время готового рилса). */
export function zoomAt(t: number, shots: EditPlan["shots"], accents: EditPlan["accents"]) {
  let z = 1;
  for (const s of shots) {
    if (t >= s.start && t < s.end) {
      z += s.zoom - 1 + (PUSH * (t - s.start)) / (s.end - s.start);
      break;
    }
  }
  for (const a of accents) {
    const end = a.end + ACCENT_OUT;
    if (t >= a.start && t <= end) {
      const x = Math.min(Math.max(Math.min((t - a.start) / ACCENT_IN, (end - t) / ACCENT_OUT), 0), 1);
      z += (ACCENT_ZOOM * (1 - Math.cos(Math.PI * x))) / 2;
    }
  }
  return z;
}

export const MUSIC_TRACKS = [
  { id: "lofi", name: "Лоуфай" },
  { id: "ambient", name: "Эмбиент" },
  { id: "drive", name: "Драйв" },
  { id: "cinema", name: "Кино" },
] as const;

export type Job = {
  id: string;
  name: string;
  status: "queued" | "processing" | "ready" | "error";
  /** queue — стрим ждёт облачное распознавание (оно было перегружено) */
  stage: "download" | "queued" | "queue" | "audio" | "transcribe" | "highlights" | "face" | "done";
  progress: number;
  error?: string | null;
  duration?: number;
  width?: number;
  height?: number;
  language?: string | null;
  device?: string | null;
  phrases?: Phrase[];
  highlights?: Highlight[];
  faceX?: number | null;
  faceY?: number | null;
  plan?: EditPlan;
  /** Путь кадра за спикером: [время исходника, положение 0..1]. mode=speaker — камера режет на того, кто говорит */
  track?: { points: [number, number][]; fy: number; mode?: "speaker"; shots?: [number, number][] } | null;
  /** Постоянные участники (двое и больше) — для «экрана пополам» */
  speakers?: Speaker[];
  /** Когда двое участников в кадре вместе (время исходника): «экран пополам» — только там, остальное — обычный кадр */
  together?: [number, number][];
  /** Free: сколько клипов из видео можно скачать (null — без ограничения) и какие уже скачаны ("начало-конец" в десятых секунды) */
  exportLimit?: number | null;
  exported?: string[];
  /** Первое видео аккаунта — открыто целиком */
  trial?: boolean;
  /** no_audio — нет звука, no_speech — речь не найдена, unclear — распознано неуверенно */
  speech?: "no_audio" | "no_speech" | "unclear" | null;
  peaks?: number[];
  /** Громкость речи (dBFS) — эффекты ставятся относительно голоса */
  voiceDb?: number | null;
  /** Где между словами звучит не тишина (музыка, шум зала) — «Убирать паузы» это не режет (как движок) */
  sound?: [number, number][] | null;
  /** Звуки эффектов и правила их выбора — от движка, чтобы превью звучало как рендер */
  sfxKit?: SfxKit;
  /** stream — стрим: 10 лучших моментов, вертикаль «вебка сверху, игра снизу» */
  mode?: "stream" | null;
  /** Стрим: рамка вебки (доли кадра) и лицо в ней [cx, cy, ширина]; null — вебки нет (stream.find_facecam) */
  facecam?: Facecam | null;
};

export type Facecam = { x: number; y: number; w: number; h: number; face: [number, number, number] };

/** Участник подкаста: где лицо и какое окно исходника показать в половине экрана (доли кадра) */
export type Panel = { x: number; y: number; w: number; h: number };
export type Speaker = { x: number; y: number; size: number; panel: Panel };

export type RecentJob = { id: string; name: string; duration: number; created: number; clips: number; mode?: "stream" | null };

/**
 * Надпись, эмодзи или стрелка поверх видео (до 20 на клип). Лежит над видео и субтитрами, под водяным знаком.
 * x, y — центр в долях готового кадра; start/end — время исходника, как у субтитров: видно, пока это место
 * исходника есть в клипе (вырезанное не показывается).
 */
export type Overlay = {
  id: string;
  kind: "text" | "emoji" | "arrow";
  /** До 60 знаков; у эмодзи — сам эмодзи, у стрелки не используется */
  text: string;
  x: number;
  y: number;
  /** 0.3–3, 1 — обычный размер */
  scale: number;
  /** −45…45 градусов */
  rotate: number;
  start: number;
  end: number;
  /** Вид надписи; у эмодзи и стрелки не используется */
  style: "plate" | "sticker" | "outline" | "marker";
  /** Акцентный цвет "#RRGGBB" или null — цвет по умолчанию */
  color: string | null;
};

export type RenderOptions = {
  start: number;
  end: number;
  /** manual — слово из субтитра, который человек вписал сам: это речь (паузой не вырезается) и не паразит */
  phrases: {
    words: { text: string; start: number; end: number; filler?: boolean; manual?: boolean }[];
    emoji: string | null;
  }[];
  style: string;
  size: number;
  captionY: number;
  accent: string | null;
  textColor: string | null;
  cropX: number;
  faceX: number | null;
  faceY: number | null;
  frameScale: number;
  hook: string | null;
  removePauses: boolean;
  zoom: boolean;
  progressBar: boolean;
  emoji: boolean;
  removeFillers: boolean;
  sfx: SfxStyle;
  sfxMeme: boolean;
  sfxVolume: number;
  music: string | null;
  musicVolume: number;
  /** Громкость звука самого видео 0–100: 0 — без звука (музыка и эффекты остаются), 100 — как в исходнике */
  voiceVolume?: number;
  /** Вырезанные куски клипа — пары [начало, конец] во времени исходника (до 50, внутри клипа): в рилсе их нет */
  cuts?: [number, number][];
  /** «Чистый звук»: гул и шум убраны, громкость голоса выровнена — только у звука исходника, до музыки и эффектов */
  cleanAudio?: boolean;
  /** Скорость готового клипа 1.0–1.5 (шаг 0.05), голос без «мультяшности». Концовка-логотип не ускоряется */
  speed?: number;
  /** «Холодное начало»: [начало, конец] исходника (1–4 с, внутри оставленного) — играет первым, потом вспышка и клип с начала */
  coldOpen?: [number, number] | null;
  /** Надписи, эмодзи и стрелки поверх видео */
  overlays?: Overlay[];
  /** stream — вебка сверху, игра снизу (у стрима с найденной вебкой) */
  layout: Layout;
  aspect: Aspect;
  /** Водяной знак по желанию на платном тарифе */
  badge: boolean;
  /** Название клипа, как в списке на сайте, — имя файла в архиве «Скачать все» */
  name?: string | null;
  /** Стиль монтажа: «Кино» — тёмный цвет, хук въезжает, крупные суммы, чёрно-белая цитата, затемнение (src/lib/cinema.ts) */
  look?: "cinema" | null;
  /** «Кино»: настоящие видео для вставок — тема → ролик со стока (тот же, что в превью; /api/stock) */
  brollStock?: Record<string, { id: number; url: string }>;
};

export type RenderState = {
  id: string;
  status: "queued" | "rendering" | "done" | "error";
  progress: number;
  error?: string | null;
  duration?: number;
};

/** Язык сайта в момент вызова: <html lang> держат в актуальном виде layout и переключатель RU/EN. */
const uiLang = (): "ru" | "en" =>
  typeof document !== "undefined" && document.documentElement.lang === "en" ? "en" : "ru";

/** Запасные тексты ошибок клиента — на языке сайта (сообщения самого движка переводит движок по X-Lang). */
const ERR = {
  ru: {
    engine: (status: number) => `Ошибка движка (${status})`,
    upload: "Не удалось загрузить файл",
    offline: "Движок недоступен",
    /** paidMax — лимит Pro и Studio: его показываем только во Free и гостю */
    tooLong: (m: number, paidMax: number | null) =>
      paidMax
        ? `Видео длиннее ${m} минут. Во Free — до ${m} минут, в Pro и Studio — до ${paidMax}.`
        : `Видео длиннее ${m} минут. Загрузите кусок покороче.`,
    fromUrl: "Не удалось добавить видео по ссылке",
  },
  en: {
    engine: (status: number) => `Engine error (${status})`,
    upload: "Couldn't upload the file",
    offline: "The engine is unavailable",
    tooLong: (m: number, paidMax: number | null) =>
      paidMax
        ? `The video is longer than ${m} minutes. Free allows up to ${m} minutes, Pro and Studio up to ${paidMax}.`
        : `The video is longer than ${m} minutes. Upload a shorter part.`,
    fromUrl: "Couldn't add the video from this link",
  },
};
const err = () => ERR[uiLang()];

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    // detail проверки запроса (422) — список полей, а не текст: тогда показываем общее сообщение
    throw new EngineError(typeof body?.detail === "string" ? body.detail : err().engine(res.status), res.status);
  }
  return res.json();
}

/* ——— Доступ к движку: токен выдаёт сайт (/api/engine-token) по сессии пользователя ——— */
export type EngineUser = { name: string; email: string | null; anon: boolean; plan: string };
let session: { token: string; exp: number; user: EngineUser } | null = null;

/** Токен и пользователь. Если никто не вошёл — тихо создаём гостя (первое видео без регистрации).
 *  guest=false — гостя не создаём: без входа будет ошибка 401. */
export async function engineSession(force = false, guest = true) {
  if (!force && session && session.exp - Date.now() / 1000 > 60) return session;
  let res = await fetch("/api/engine-token", { cache: "no-store" });
  if (res.status === 401 && guest) {
    const { authClient } = await import("./auth-client");
    await authClient.signIn.anonymous();
    res = await fetch("/api/engine-token", { cache: "no-store" });
  }
  session = await json<typeof session & object>(res);
  return session;
}

/** Токен для адресов <video>/<a>, где нельзя передать заголовок. */
const withToken = (url: string) => (session ? `${url}${url.includes("?") ? "&" : "?"}t=${session.token}` : url);

async function efetch(path: string, init: RequestInit = {}, retry = true, fresh = false): Promise<Response> {
  const { token } = await engineSession(fresh);
  let res: Response;
  try {
    res = await fetch(`${ENGINE_URL}${path}`, {
      cache: "no-store",
      ...init,
      headers: { ...init.headers, Authorization: `Bearer ${token}`, "X-Lang": uiLang() },
    });
  } catch {
    // Машина Vercel Sandbox уснула — будим и повторяем один раз
    if (SANDBOX && retry && (await wakeEngine({ background: true }))) return efetch(path, init, false, fresh);
    // Вместо браузерного «Failed to fetch» — понятный текст на языке сайта
    throw new Error(err().offline);
  }
  if (SANDBOX && retry && res.status >= 502 && res.status <= 504 && (await wakeEngine({ background: true }))) {
    return efetch(path, init, false, fresh);
  }
  if (res.status === 401 && retry) {
    await engineSession(true);
    return efetch(path, init, false);
  }
  return res;
}

/* ——— Движок в Vercel Sandbox: машина спит, пока не нужна ——— */
export type WakeState =
  | { state: "online"; url: string; busy: number; maxMinutes: number | null; paidMaxMinutes: number | null }
  | { state: "asleep" }
  | { state: "installing"; step: string }
  | { state: "starting" }
  | { state: "failed"; detail: string }
  | { state: "quota"; detail?: string }
  | { state: "unavailable"; detail: string };

/** Ограничения сервера: видео длиннее — не берём (узнаём, когда движок проснётся).
 *  maxMinutes — для гостя и Free, paidMaxMinutes — для Pro, Studio и создателя; null — без ограничения или ещё не знаем. */
export const engineLimits: { maxMinutes: number | null; paidMaxMinutes: number | null } = {
  maxMinutes: null,
  paidMaxMinutes: null,
};

/** Pro, Studio и создатель — видео длиннее, чем во Free (как PAID_PLANS в движке). */
const paidPlan = (plan?: string | null, anon?: boolean) => !anon && ["pro", "studio", "creator"].includes(plan ?? "");

/** Самое длинное видео плана в минутах (как max_minutes в движке). */
export function maxMinutesFor(plan?: string | null, anon?: boolean): number | null {
  return paidPlan(plan, anon) ? engineLimits.paidMaxMinutes : engineLimits.maxMinutes;
}

let waking: Promise<boolean> | null = null;
let failedAt = 0; // последняя неудача: пару десятков секунд не дёргаем сервер снова
let lastFail: WakeState | null = null;
const wakeListeners = new Set<(s: WakeState) => void>();

async function askEngine(body: { peek?: boolean; retry?: boolean }): Promise<{ status: number; state: WakeState }> {
  try {
    const res = await fetch("/api/engine", {
      method: "POST",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.ok) {
      const state: WakeState = await res.json();
      if (state.state === "online") {
        ENGINE_URL = state.url.replace(/\/+$/, "");
        engineLimits.maxMinutes = state.maxMinutes;
        engineLimits.paidMaxMinutes = state.paidMaxMinutes ?? null; // сайт новее движка — поля может не быть
      }
      return { status: res.status, state };
    }
    return { status: res.status, state: { state: "unavailable", detail: `HTTP ${res.status}` } };
  } catch {
    return { status: 0, state: { state: "starting" } }; // сеть моргнула — спросим ещё раз
  }
}

/**
 * Будит движок и ждёт, пока он ответит (первая установка — до 10 минут, дальше — секунды).
 * Никогда не бросает исключений: false — движок недоступен, причину получат подписчики onState.
 * retry — повторить установку после ошибки. background — фоновый вызов (из efetch), а не действие человека.
 */
export function wakeEngine(
  opts: { retry?: boolean; background?: boolean; onState?: (s: WakeState) => void } = {},
): Promise<boolean> {
  if (!SANDBOX) return Promise.resolve(true);
  // Фоновые запросы после свежей неудачи сервер не долбят (опрос проекта зовёт нас раз в секунду).
  // Действие человека — загрузка, ссылка, экспорт — всегда спрашивает сервер заново
  if (opts.background && !opts.retry && lastFail && Date.now() - failedAt < 20_000) {
    opts.onState?.(lastFail);
    return Promise.resolve(false);
  }
  if (opts.onState) wakeListeners.add(opts.onState);
  const done = (ok: boolean) => {
    if (opts.onState) wakeListeners.delete(opts.onState);
    return ok;
  };
  // Кто-то уже будит — ждём вместе; просьба переустановить идёт своим запросом
  if (waking && !opts.retry) return waking.then(done);
  const notify = (s: WakeState) => wakeListeners.forEach((fn) => fn(s));
  const fail = (s: WakeState) => {
    lastFail = s;
    failedAt = Date.now();
    notify(s);
    return false;
  };
  const run = async () => {
    try {
      await engineSession(); // /api/engine пускает только вошедших (гость тоже подходит)
    } catch (e) {
      return fail({ state: "unavailable", detail: e instanceof Error ? e.message : String(e) });
    }
    const installDeadline = Date.now() + 20 * 60_000;
    let startingSince = 0;
    let reauthed = false;
    let serverErrors = 0;
    let first = true;
    while (Date.now() < installDeadline) {
      const { status, state: s } = await askEngine({ retry: first && opts.retry });
      first = false;
      if (status === 401 && !reauthed) {
        reauthed = true; // вышли в другой вкладке или сессия истекла — входим гостем заново
        await engineSession(true).catch(() => null);
        continue;
      }
      if (status >= 500 && ++serverErrors <= 5) {
        notify({ state: "starting" }); // функция сайта не дождалась машины — спросим ещё раз
        await new Promise((r) => setTimeout(r, 3000));
        continue;
      }
      if (s.state === "online") {
        lastFail = null;
        notify(s);
        return true;
      }
      if (s.state === "failed" || s.state === "quota" || s.state === "unavailable") return fail(s);
      notify(s);
      if (s.state === "starting") {
        startingSince ||= Date.now();
        // После установки старт — секунды; четыре минуты «запуска» значат, что что-то не так
        if (Date.now() - startingSince > 4 * 60_000) return fail({ state: "unavailable", detail: "timeout" });
      } else startingSince = 0;
      await new Promise((r) => setTimeout(r, s.state === "installing" ? 5000 : 2000));
    }
    return fail({ state: "unavailable", detail: "timeout" });
  };
  const p = run().finally(() => {
    if (waking === p) waking = null;
  });
  waking = p;
  return p.then(done);
}

/** Постоянная подписка на ход пробуждения (экран ожидания в редакторе). Возвращает отписку. */
export function subscribeWake(fn: (s: WakeState) => void) {
  wakeListeners.add(fn);
  return () => {
    wakeListeners.delete(fn);
  };
}

/** Работает ли движок прямо сейчас — не будя машину. Заодно продлевает её сеанс, пока человек активен. */
export async function peekEngine(): Promise<WakeState> {
  if (!SANDBOX) return { state: "online", url: ENGINE_URL, busy: 0, maxMinutes: null, paidMaxMinutes: null };
  try {
    await engineSession();
  } catch (e) {
    return { state: "unavailable", detail: e instanceof Error ? e.message : String(e) };
  }
  return (await askEngine({ peek: true })).state;
}

/**
 * Есть ли связь с движком. В режиме Vercel Sandbox машину не будим: asleep — спит и проснётся,
 * когда пользователь загрузит видео или откроет проект.
 */
export async function engineHealth(
  onState?: (s: WakeState) => void,
): Promise<{ ok: boolean; asleep?: boolean; ffmpeg?: boolean; nvenc?: boolean } | null> {
  if (SANDBOX) {
    const peek = await peekEngine();
    // «Запуск» при подглядывании — сеть моргнула или машина как раз засыпает; будить её никто не будит, так что это «спит».
    // Ход настоящего пробуждения показывают только сами пробуждения
    const s: WakeState = peek.state === "starting" ? { state: "asleep" } : peek;
    onState?.(s);
    if (s.state === "online") return { ok: true };
    if (s.state === "asleep" || s.state === "installing") return { ok: true, asleep: true };
    return null;
  }
  try {
    const res = await fetch(`${ENGINE_URL}/health`, { cache: "no-store" });
    if (!res.ok) return null;
    const h = await res.json();
    // Свой сервер: лимиты длины видео — тоже из /health (в режиме sandbox их приносит /api/engine)
    engineLimits.maxMinutes = h.maxMinutes ?? null;
    engineLimits.paidMaxMinutes = h.paidMaxMinutes ?? null;
    return h;
  } catch {
    return null;
  }
}

/** Длина видеофайла в секундах (по метаданным в браузере) — чтобы не загружать заведомо слишком длинное. */
export function fileDuration(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const v = document.createElement("video");
    const url = URL.createObjectURL(file);
    const finish = (d: number | null) => {
      URL.revokeObjectURL(url);
      resolve(d);
    };
    v.preload = "metadata";
    v.onloadedmetadata = () => finish(Number.isFinite(v.duration) ? v.duration : null);
    v.onerror = () => finish(null);
    setTimeout(() => finish(null), 8000);
    v.src = url;
  });
}

/** Загрузка через XHR — ради прогресса. Токен свежий: лимиты зависят от плана, а план могли сменить.
 *  mode "stream" — стрим (Studio): до STREAM_MAX_MINUTES, движок ищет 10 моментов и вебку */
export async function uploadVideo(file: File, onProgress: (p: number) => void, mode?: "stream"): Promise<{ id: string }> {
  if (!(await wakeEngine())) throw new Error(err().offline);
  const { token, user } = await engineSession(true);
  // Лимит длины — по плану: заведомо длинное видео не грузим (движок всё равно проверит сам)
  const max = mode === "stream" ? STREAM_MAX_MINUTES : maxMinutesFor(user.plan, user.anon);
  if (max) {
    const d = await fileDuration(file);
    const paidMax = mode === "stream" || paidPlan(user.plan, user.anon) ? null : engineLimits.paidMaxMinutes;
    if (d && d > max * 60 + 5) throw new EngineError(err().tooLong(max, paidMax), 400);
  }
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${ENGINE_URL}/jobs${mode === "stream" ? "?mode=stream" : ""}`);
    xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.setRequestHeader("X-Lang", uiLang());
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      try {
        const body = JSON.parse(xhr.responseText);
        if (xhr.status >= 200 && xhr.status < 300) resolve(body);
        else reject(new EngineError(body?.detail || err().upload, xhr.status));
      } catch {
        reject(new Error(err().upload));
      }
    };
    xhr.onerror = () => reject(new Error(err().offline));
    const form = new FormData();
    form.append("file", file);
    xhr.send(form);
  });
}

/** Видео по ссылке (YouTube, VK Видео, Rutube, Twitch): движок скачает его сам. rights — пользователь подтвердил права.
 *  mode "stream" — запись стрима (Studio) */
export async function createJobFromUrl(url: string, rights: boolean, mode?: "stream"): Promise<{ id: string }> {
  if (!(await wakeEngine())) throw new Error(err().offline);
  // Свежий токен: лимиты зависят от плана
  const res = await efetch(
    "/jobs/from-url",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(mode ? { url, rights, mode } : { url, rights }),
    },
    true,
    true,
  );
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new EngineError(body?.detail || err().fromUrl, res.status);
  return body;
}

/** «Повторить» стрим, который не дошёл до конца: движок продолжит с уже распознанного */
export async function retryJob(id: string): Promise<void> {
  if (!(await wakeEngine())) throw new Error(err().offline);
  const res = await efetch(`/jobs/${id}/retry`, { method: "POST" });
  if (!res.ok) await json(res); // бросит EngineError с текстом движка
}

export type CoverOptions = {
  t: number;
  title: string;
  accent: string | null;
  cropX: number;
  faceX: number | null;
  faceY: number | null;
  frameScale: number;
  layout: Layout;
  aspect: Aspect;
  /** Водяной знак по желанию на платном тарифе — как у клипа */
  badge: boolean;
};

/** Обложка рилса (JPG 1080×1920): кадр в момент t с кадрированием клипа и крупный заголовок. */
export async function makeCover(jobId: string, opts: CoverOptions): Promise<Blob> {
  const res = await efetch(
    `/jobs/${jobId}/cover`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(opts) },
    true,
    true, // водяной знак зависит от плана
  );
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new EngineError(body?.detail || `Engine error (${res.status})`, res.status);
  }
  return res.blob();
}

/** Лимиты и расход из движка (GET /usage): видео за сутки и минуты видео за календарный месяц (по Москве). */
export type EngineUsage = {
  /** guest | free | pro | studio | creator */
  plan: string;
  /** Самое длинное видео плана в минутах; 0 — без ограничения (движок на своём компьютере) */
  maxVideoMinutes: number;
  day: { used: number; cap: number | null; resetsInHours: number | null };
  month: { usedMinutes: number; capMinutes: number | null; resetsAt: string };
};

/**
 * Сколько видео и минут потрачено — не будя машину: спит или недоступна — null. Без входа тоже null:
 * гостя ради цифр не создаём. Токен свежий — план могли сменить (оплата, промокод).
 */
export async function engineUsage(): Promise<EngineUsage | null> {
  try {
    await engineSession(true, false);
    if (SANDBOX && (await peekEngine()).state !== "online") return null;
    const res = await efetch("/usage", {}, false); // retry=false: спящую машину efetch не будит
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

/** Ошибка движка с HTTP-статусом: 403/429 — упёрлись в лимит, нужна регистрация или Pro. */
export class EngineError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export const listJobs = () => efetch("/jobs").then(json<RecentJob[]>);

export const deleteJob = (id: string) => efetch(`/jobs/${id}`, { method: "DELETE" }).then(json<{ ok: boolean }>);

export const sourceUrl = (id: string) => withToken(`${ENGINE_URL}/jobs/${id}/source`);

export const getJob = (id: string) => efetch(`/jobs/${id}`).then(json<Job>);

export async function startRender(jobId: string, opts: RenderOptions) {
  if (!(await wakeEngine())) throw new Error(err().offline);
  // Свежий токен: водяной знак зависит от плана
  const res = await efetch(
    `/jobs/${jobId}/render`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(opts) },
    true,
    true,
  );
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    // detail проверки запроса (422) — список полей, а не текст: тогда показываем общее сообщение
    throw new EngineError(typeof body?.detail === "string" ? body.detail : err().engine(res.status), res.status);
  }
  return res.json() as Promise<{ id: string }>;
}

/** Ещё три хука для клипа [start, end] — нейросеть пишет их по тексту клипа (лимит запросов в час — у движка) */
export const hookIdeas = (id: string, start: number, end: number) =>
  efetch(`/jobs/${id}/hooks`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ start, end }),
  }).then(json<{ hooks: HookIdea[] }>);

/** Субтитры на другом языке: фразы с таймингом по речи и переведённые хуки. */
export const translateJob = (id: string, target: string) =>
  efetch(`/jobs/${id}/translate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ target }),
  }).then(json<{ phrases: Phrase[]; titles: Record<string, string> }>);

export const getRender = (id: string) => efetch(`/renders/${id}`).then(json<RenderState>);

export const renderFileUrl = (id: string) => withToken(`${ENGINE_URL}/renders/${id}/file`);

/** «Скачать все» одним ZIP — в Studio (и у создателя); тот же список, что BUNDLE_PLANS в движке */
export const canBundle = (u: EngineUser | null | undefined) => Boolean(u && !u.anon && ["studio", "creator"].includes(u.plan));

/**
 * Готовые клипы проекта одним ZIP. slots — рендеры по местам клипов в списке ("" — клип не собран): номер места
 * и есть номер файла в архиве. Сначала будим движок и просим архив, но тело не читаем — смотрим только ответ:
 * ошибку (клипы пропали, сменился тариф) покажет окно, а не страница ошибки вместо редактора. Движок собирает
 * архив один раз, так что скачивание по возвращённой ссылке берёт уже готовый файл.
 */
export async function prepareBundle(jobId: string, slots: string[]): Promise<string> {
  const path = `/jobs/${jobId}/bundle?ids=${slots.join(",")}`;
  const ctrl = new AbortController();
  const res = await efetch(path, { signal: ctrl.signal });
  if (!res.ok) await json(res); // бросит EngineError с текстом движка
  ctrl.abort();
  return withToken(`${ENGINE_URL}${path}`);
}

/** Положение кадра в момент t — линейно между опорными точками, как в движке. */
/** Формат готового видео и его размер в пикселях (короткая сторона всегда 1080 — как FORMATS в движке) */
export type Aspect = "9:16" | "16:9" | "1:1";
export const ASPECTS: Aspect[] = ["9:16", "1:1", "16:9"];
export const CANVAS: Record<Aspect, { w: number; h: number }> = {
  "9:16": { w: 1080, h: 1920 },
  "16:9": { w: 1920, h: 1080 },
  "1:1": { w: 1080, h: 1080 },
};

/** Ширина окна (доля кадра), под которую движок посчитал путь камеры: вертикальный рилс 9:16 (track_frac). */
export function trackFrac(sw: number, sh: number) {
  return sw / sh > 9 / 16 ? (sh * 9) / 16 / sw : 1;
}

/** Путь камеры, посчитанный для окна frac0, — для окна frac1 с тем же центром (face_track.retarget). */
export function retarget(p: number, frac0: number, frac1: number) {
  const lo0 = frac0 / 2;
  const lo1 = frac1 / 2;
  if (1 - 2 * lo1 <= 1e-6) return 0.5;
  const center = lo0 + p * (1 - 2 * lo0);
  return Math.min(Math.max((center - lo1) / (1 - 2 * lo1), 0), 1);
}

export type Layout = "single" | "split" | "stream";

/** Стримы — в Studio (и у создателя): тот же список, что STREAM_PLANS в движке */
export const canStream = (u: EngineUser | null | undefined) => Boolean(u && !u.anon && ["studio", "creator"].includes(u.plan));
/** Стрим длиной до 4 часов; минуты месяца — четверть длины (STREAM_MAX_MINUTES, STREAM_MINUTE_RATE в движке) */
export const STREAM_MAX_MINUTES = 240;
export const STREAM_MINUTE_RATE = 0.25;
/** Стрим: доля высоты под вебку (stream.STREAM_TOP), вебку режем чуть внутри её рамки (CAM_INSET),
 *  хук — на игре, на HOOK_GAP px ниже стыка (как в движке) */
export const STREAM_TOP = 0.4;
const CAM_INSET = 0.92;
export const STREAM_HOOK_GAP = 132;

/** Высота окна вебки в px готового кадра — чётная, как top_h в движке */
export const streamTopPx = (oh: number) => Math.floor((oh * STREAM_TOP) / 2) * 2;

/** Окна исходника для «вебка сверху, игра снизу» (stream.stream_panels): вебка — внутри своей рамки,
 *  игра — во всю высоту по центру, но мимо вебки */
export function streamPanels(cam: Facecam, sw: number, sh: number, ow: number, oh: number): [Panel, Panel] {
  const topH = streamTopPx(oh);
  const botH = oh - topH;
  const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
  const fit = (cx: number, cy: number, cw: number, ch: number, aspect: number): Panel => {
    if (cw / ch < aspect) cw = ch * aspect;
    else ch = cw / aspect;
    const k = Math.min(1, sw / cw, sh / ch);
    cw *= k;
    ch *= k;
    const x0 = Math.min(Math.max(cx - cw / 2, 0), sw - cw);
    const y0 = Math.min(Math.max(cy - ch / 2, 0), sh - ch);
    return { x: r4(x0 / sw), y: r4(y0 / sh), w: r4(cw / sw), h: r4(ch / sh) };
  };
  const inside = (cx: number, cy: number, cw: number, ch: number, aspect: number) =>
    cw / ch > aspect ? fit(cx, cy, ch * aspect, ch, aspect) : fit(cx, cy, cw, cw / aspect, aspect);
  const fx = cam.x * sw;
  const fy = cam.y * sh;
  const fw = cam.w * sw;
  const fh = cam.h * sh;
  const top = inside(fx + fw / 2, fy + fh / 2, fw * CAM_INSET, fh * CAM_INSET, ow / topH);
  const game = fit(sw / 2, sh / 2, sw, sh, ow / botH);
  const gw = game.w * sw;
  let gx = game.x * sw;
  if (fx < gx + gw && fx + fw > gx) {
    gx = fx + fw / 2 < sw / 2 ? Math.min(fx + fw, sw - gw) : Math.max(fx - gw, 0);
    game.x = r4(gx / sw);
  }
  return [top, game];
}

type Person = { x: number; y: number; size: number };
// «Пополам»: окно — не уже SPLIT_MIN_FACES лиц участника, лицо второго в окно не попадает (face_track.py)
const SPLIT_MIN_FACES = 1.8;
const SPLIT_OTHER = 0.6;

/** Двое достаточно далеко друг от друга, чтобы «пополам» показать каждого отдельно (face_track.split_apart). */
export function splitApart(a: Person, b: Person, sw: number) {
  const dx = Math.abs(a.x - b.x) * sw;
  return ([[a, b], [b, a]] as const).every(([p, o]) => 2 * (dx - o.size * sw * SPLIT_OTHER) >= p.size * sw * SPLIT_MIN_FACES);
}

/** Окно исходника вокруг участника под окно «экрана пополам» с пропорцией aspect (face_track.panel_rect).
 *  other — второй участник: окно сужаем, чтобы его лицо не попало в кадр */
export function panelRect(person: Person, sw: number, sh: number, aspect: number, other?: Person): Panel {
  let cw = Math.min(Math.max(person.size * sw * 3.4, sw * 0.28), sw, sh * aspect);
  if (other) {
    const gap = Math.abs(person.x - other.x) * sw - other.size * sw * SPLIT_OTHER;
    cw = Math.min(cw, Math.max(2 * gap, person.size * sw * SPLIT_MIN_FACES));
  }
  const ch = cw / aspect;
  const x0 = Math.min(Math.max(person.x * sw - cw / 2, 0), sw - cw);
  const y0 = Math.min(Math.max(person.y * sh - ch * 0.52, 0), sh - ch);
  return { x: x0 / sw, y: y0 / sh, w: cw / sw, h: ch / sh };
}

export function trackAt(t: number, points: [number, number][]) {
  if (t <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [t1, p1] = points[i];
    if (t < t1) {
      const [t0, p0] = points[i - 1];
      return p0 + ((p1 - p0) * (t - t0)) / (t1 - t0 || 1);
    }
  }
  return points[points.length - 1][1];
}

export const assetUrl = (name: string) => `${ENGINE_URL}/assets/${name}.wav`;
/** Звук эффекта: ?v — хеш файла, чтобы новый звук не застрял в кэше браузера */
export const sfxUrl = (name: string, sha: string) => `${assetUrl(name)}?v=${sha}`;

/** Адрес трека для превью: встроенный (lofi…) или загруженный (custom:<id>). */
export const musicUrl = (music: string) =>
  music.startsWith("custom:") ? withToken(`${ENGINE_URL}/music/${music.slice(7)}`) : assetUrl(`music_${music}`);

export async function uploadMusic(file: File): Promise<{ id: string; name: string }> {
  const form = new FormData();
  form.append("file", file);
  return efetch("/music", { method: "POST", body: form }).then(json<{ id: string; name: string }>);
}
