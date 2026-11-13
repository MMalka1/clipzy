"use client";

import Link from "next/link";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Check,
  Download,
  Lock,
  Clock,
  CloudOff,
  Film,
  Image as ImageIcon,
  Info,
  Link2,
  LoaderCircle,
  Pause,
  Play,
  Plus,
  RotateCw,
  Scissors,
  Sparkles,
  Trash2,
  TriangleAlert,
  Upload,
  X,
  Zap,
} from "lucide-react";
import AuthModal from "@/components/AuthModal";
import ShareClip from "./ShareClip";
import BigWordmark from "@/components/BigWordmark";
import LegalLinks from "@/components/LegalLinks";
import LangSwitch from "@/components/LangSwitch";
import { HandCheck, Note } from "@/components/Hand";
import { LogoIcon, Sticker, Wordmark } from "@/components/Logo";
import Marked from "@/components/Marked";
import UserMenu from "@/components/UserMenu";
import { fakePeaks } from "@/components/Waveform";
import { CAPTION_STYLES, captionVars, formatTime, segmentText } from "@/lib/captions";
import {
  CALLOUT_LEAD,
  CALLOUT_LEN,
  CINEMA_FADE_IN,
  CINEMA_FADE_OUT,
  BROLL_LEN,
  cinemaBrolls,
  cinemaCallouts,
  cinemaEndcard,
  cinemaFreeze,
  cinemaQuote,
  ENDCARD_LEN,
  STOCK_THEMES,
  type StockClip,
  stockPick,
  flashAlpha,
  flashTimes,
  localizeLabel,
} from "@/lib/cinema";
import {
  cleanProject,
  dropProject,
  markLocalSaved,
  RestoreError,
  restoreProject,
  type SavedProject,
  type SubsEntry,
  writeLocal,
  writeServer,
} from "@/lib/project-save";
import {
  type Highlight,
  type EngineUser,
  type Job,
  type Panel,
  type Phrase,
  type RecentJob,
  type Aspect,
  type EngineUsage,
  type Overlay,
  type RenderOptions,
  type RenderState,
  type WakeState,
  SANDBOX,
  canBundle,
  prepareBundle,
  engineUsage,
  fileDuration,
  peekEngine,
  subscribeWake,
  wakeEngine,
  sfxUrl,
  engineHealth,
  musicUrl,
  EngineError,
  deleteJob,
  engineSession,
  getJob,
  getRender,
  listJobs,
  sourceUrl,
  renderFileUrl,
  startRender,
  trackAt,
  CANVAS,
  panelRect,
  splitApart,
  retarget,
  trackFrac,
  translateJob,
  hookIdeas,
  HOOK_KINDS,
  type HookIdea,
  uploadVideo,
  createJobFromUrl,
  retryJob,
  canStream,
  streamPanels,
  streamTopPx,
  STREAM_HOOK_GAP,
  STREAM_MAX_MINUTES,
  STREAM_MINUTE_RATE,
  makeCover,
  zoomAt,
} from "@/lib/engine";
import { track as trackGoal } from "@/lib/analytics"; // «track» в редакторе — слежение за лицом
import { extractPeaks } from "@/lib/peaks";
import { type ClipSfx3, type SfxCtx, clipSfx3, cueGaps } from "@/lib/sfx";
import { COLD_MAX, COLD_MIN, coldForPhrase, coldParts, coldSuggestions, coldWhoosh, fitCold } from "@/lib/coldopen";
import Inspector, { DEFAULT_SETTINGS, type Settings, STREAM_CAPTION_Y, speedLabel } from "./Inspector";
import MontagePanel, {
  ColdFlash,
  ColdHandles,
  ColdOverlay,
  SpeechLane,
  type ColdPhrase,
  type ColdView,
  CutOverlay,
  type Edge,
  type Piece,
  type PieceResult,
  type SplitResult,
  TrimHandles,
  WAVE_H,
} from "./MontagePanel";
import Preview, { previewWidth } from "./Preview";
import { WaveCanvas, ZoomControls, ZoomOverview, useTimelineZoom, useZoomGestures } from "./TimelineZoom";
import PhraseList, { useSubtitleEdits } from "./PhraseList";
import OverlayLayer from "./OverlayLayer";
import OverlayPanel, { OverlayTabLabel, primeOverlays, useOverlays } from "./OverlayPanel";
import { ClipsFound, ClipSwitcher, type ClipCard } from "./ClipsFound";
import BuyPro from "@/components/BuyPro";
import LogoSting from "@/components/LogoSting";
import PlanBadge, { isPaidPlan } from "@/components/PlanBadge";
import { useLocale } from "@/i18n/client";
import av from "@/i18n/dict/av";
import editor from "@/i18n/dict/editor";
import montage from "@/i18n/dict/montage";

type Stage = "upload" | "uploading" | "processing" | "editor";
type Range = { start: number; end: number };
/** «Скачать все»: клип из подборки и его рендер */
type BatchItem = {
  id: number;
  title: string;
  rid: string | null;
  status: "waiting" | "rendering" | "done" | "error";
  progress: number;
  error?: string | null;
};
/**
 * Сборка «Скачать все». sig — настройки всех клипов на момент нажатия: те же настройки — готовые клипы берём снова.
 * stopped — сборку остановили (человек или отказ движка): остальные клипы ждут «Собрать оставшиеся».
 * open — окно показано; закрытое окно сборку не забывает
 */
type Batch = {
  jobId: string;
  /** Номер запуска: новое окно на каждый запуск — без ошибки архива от прошлого */
  run: number;
  sig: string;
  items: BatchItem[];
  running: boolean;
  stopped: boolean;
  stopping?: boolean;
  open: boolean;
};

const FALLBACK_PEAKS = fakePeaks(480, 5);
const PAUSE_MIN = 0.45; // как в движке
const PAUSE_PAD = 0.12;
const MIN_CLIP = 1; // клип короче секунды движок не соберёт («Неверный отрезок»)
const MAX_CUTS = 50; // столько вырезок на клип принимает движок
const MAX_SPLITS = 100; // разрезы живут только в редакторе — движок получает удалённые куски (cuts)

// Этапы обработки по порядку; подписи — в словаре (editor.stages)
const STAGES = ["upload", "download", "audio", "transcribe", "highlights", "face"] as const satisfies readonly (
  | Job["stage"]
  | "upload"
)[];

/** Слово, которое человек вписал сам (manual): это речь — паузой не вырезается и паразитом не бывает */
const typedWord = (w: Phrase["words"][number]) => "manual" in w && Boolean(w.manual);

/**
 * Какие куски исходника останутся в рилсе — та же логика, что keep_intervals в движке. sound — где между словами
 * звучит не тишина (job.sound, audio_fx.sound_gaps: музыка, шум зала): такую «паузу» не режем, иначе музыка рвётся
 */
function keepIntervals(
  phrases: Phrase[],
  range: Range,
  removePauses: boolean,
  removeFillers: boolean,
  sound?: [number, number][] | null,
): Range[] {
  const ws = phrases.flatMap((p) => p.words).filter((w) => w.end > range.start && w.start < range.end);
  const flags = ws.map((w) => removeFillers && Boolean(w.filler) && !typedWord(w));
  const keep = ws.filter((_, i) => !flags[i]);
  if (!keep.length || (!removePauses && !flags.some(Boolean))) return [range];
  const fillers = ws.filter((_, i) => flags[i]);
  /** В «паузе» [x, y] играет музыка или шумит зал (хотя бы 40% времени) — это не тишина, её не режем */
  const noisy = (x: number, y: number) =>
    Boolean(sound?.length) && y - x > 0.05 &&
    (sound ?? []).reduce((acc, [s0, s1]) => acc + Math.max(0, Math.min(y, s1) - Math.max(x, s0)), 0) >= 0.4 * (y - x);

  // До первого слова: паразит — режем как раньше, тишину — тоже, а музыку оставляем
  const lead = flags[0] || (removePauses && !noisy(range.start, keep[0].start - PAUSE_PAD));
  let a = lead ? Math.max(range.start, keep[0].start - (removePauses ? PAUSE_PAD : 0.04)) : range.start;
  const out: Range[] = [];
  for (let i = 0; i + 1 < keep.length; i++) {
    const cur = keep[i];
    const nxt = keep[i + 1];
    let cut: [number, number] | null = null;
    if (fillers.some((f) => cur.end <= f.start && f.start < nxt.start)) cut = [cur.end + 0.04, nxt.start - 0.04];
    else if (removePauses && nxt.start - cur.end > PAUSE_MIN && !noisy(cur.end + PAUSE_PAD, nxt.start - PAUSE_PAD)) {
      cut = [cur.end + PAUSE_PAD, nxt.start - PAUSE_PAD];
    }
    if (cut && cut[1] - cut[0] > 0.05) {
      out.push({ start: a, end: cut[0] });
      a = cut[1];
    }
  }
  const last = keep[keep.length - 1];
  const trail = flags[flags.length - 1] || (removePauses && !noisy(last.end + PAUSE_PAD + 0.15, range.end));
  out.push({
    start: a,
    end: trail ? Math.min(range.end, last.end + (removePauses ? PAUSE_PAD + 0.15 : 0.08)) : range.end,
  });
  return out.filter((r) => r.end - r.start > 0.05);
}

/** Вырезки клипа так, как их получает движок (cuts): только внутри [start, end], по порядку, наложения слиты */
function normCuts(cuts: Range[] | undefined, start: number, end: number): Range[] {
  const out: Range[] = [];
  const list = (cuts ?? [])
    .map((c) => ({ start: Math.max(c.start, start), end: Math.min(c.end, end) }))
    .filter((c) => c.end - c.start > 0.05)
    .sort((a, b) => a.start - b.start);
  for (const c of list) {
    const last = out[out.length - 1];
    if (last && c.start <= last.end) last.end = Math.max(last.end, c.end);
    else out.push(c);
  }
  return out;
}

/** Оставленные куски минус вырезанные (cuts — из normCuts): движок так же вычитает cuts из keep_intervals */
function subtractCuts(keep: Range[], cuts: Range[]): Range[] {
  if (!cuts.length) return keep;
  const out: Range[] = [];
  for (const r of keep) {
    let a = r.start;
    for (const c of cuts) {
      if (c.end <= a || c.start >= r.end) continue;
      if (c.start > a) out.push({ start: a, end: c.start });
      a = Math.max(a, c.end);
    }
    if (r.end > a) out.push({ start: a, end: r.end });
  }
  return out.filter((r) => r.end - r.start > 0.05);
}

/** Что останется от клипа whole: без пауз и паразитов (если их убираем) и без вырезок (из normCuts) — как в движке */
function clipIntervals(
  phrases: Phrase[],
  whole: Range,
  removePauses: boolean,
  removeFillers: boolean,
  cuts: Range[],
  sound?: [number, number][] | null,
): Range[] {
  const keep = subtractCuts(keepIntervals(phrases, whole, removePauses, removeFillers, sound), cuts);
  if (keep.length) return keep;
  // Вырезки съели всё, что осталось после пауз, — тогда клип без пауз-вырезок (так же и движок)
  const rest = subtractCuts([whole], cuts);
  return rest.length ? rest : [whole];
}

/** Сколько секунд вырезано (cuts — из normCuts) */
const cutLength = (cuts: Range[]) => cuts.reduce((acc, c) => acc + c.end - c.start, 0);

/** Настройки из сохранённого проекта: только понятные значения (старая версия сайта могла сохранить лишнее) */
function restoreSettings(raw: Record<string, unknown>): Settings {
  const out: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const [k, def] of Object.entries(DEFAULT_SETTINGS)) {
    const v = raw[k];
    if (v === undefined) continue;
    const ok =
      def === null ? v === null || typeof v === "string" : typeof v === typeof def && (typeof v !== "number" || Number.isFinite(v));
    if (ok) out[k] = v;
  }
  const s = out as Settings;
  if (!CAPTION_STYLES.some((x) => x.id === s.style)) s.style = DEFAULT_SETTINGS.style;
  if (!(s.aspect in CANVAS)) s.aspect = DEFAULT_SETTINGS.aspect;
  if (!["single", "split", "stream"].includes(s.layout)) s.layout = DEFAULT_SETTINGS.layout;
  if (!["off", "clean", "punchy"].includes(s.sfx)) s.sfx = DEFAULT_SETTINGS.sfx;
  return s;
}

/** Ближайшее к t значение отсортированного списка (или null): к нему липнет край клипа */
function nearest(sorted: number[], t: number): number | null {
  if (!sorted.length) return null;
  let lo = 0;
  let hi = sorted.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < t) lo = mid + 1;
    else hi = mid;
  }
  const prev = lo > 0 ? sorted[lo - 1] : null;
  return prev != null && t - prev < sorted[lo] - t ? prev : sorted[lo];
}

/** Сайт открыт локально (тогда движок — на этом же компьютере и подсказка про start-engine.bat уместна) */
const isLocalSite = () => typeof window !== "undefined" && /^(localhost|127\.0\.0\.1)$/.test(window.location.hostname);

/** Время исходника → время готового рилса. */
/** Какой клип скачан: начало и конец в десятых секунды — так же, как clip_key в движке. */
const clipKey = (a: number, b: number) => `${Math.floor(a * 10 + 0.5)}-${Math.floor(b * 10 + 0.5)}`;

/** Имя файла как название проекта: без расширения и подчёркиваний («GTA_6_ФАКТЫ.mp4» → «GTA 6 ФАКТЫ») */
function projectTitle(name: string) {
  const title = name
    .replace(/\.(mp4|mov|webm|mkv|m4v|avi)$/i, "")
    .replace(/_+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return title || name;
}

/** День сброса месячного лимита: «2026-11-01» → «1 ноября» (дату по Москве уже посчитал движок) */
function resetDay(iso: string, locale: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(locale, { day: "numeric", month: "long" });
}

function mapTime(t: number, intervals: Range[]) {
  let acc = 0;
  for (const r of intervals) {
    if (t < r.start) return acc;
    if (t <= r.end) return acc + (t - r.start);
    acc += r.end - r.start;
  }
  return acc;
}

/**
 * Наезд на лицо: при увеличении z окно кадра (ширина 1/z) сдвигается так, чтобы точка f (лицо) встала в g, —
 * насколько позволяет кадр (окно не выходит за края). Это zoom_window из render.py; здесь — та же точка
 * в виде transform-origin для scale(z): origin o остаётся на месте, (o − начало окна)·z = o.
 */
function zoomOrigin(f: number, g: number, z: number) {
  if (z <= 1.0001) return f;
  const lo = Math.min(Math.max(f - g / z, 0), 1 - 1 / z);
  return (lo * z) / (z - 1);
}

export default function Editor() {
  const locale = useLocale();
  const t = editor[locale];
  const ta = av[locale];
  const [stage, setStage] = useState<Stage>("upload");
  const [engineOk, setEngineOk] = useState<boolean | null>(null);
  const [wake, setWake] = useState<WakeState | null>(null); // движок в Vercel Sandbox: ставится или просыпается
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [fileName, setFileName] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState("");
  const [uploadP, setUploadP] = useState(0);
  // Видео по ссылке: адрес, подтверждение прав и флаг «исходник у движка»
  const [link, setLink] = useState("");
  const [linkRights, setLinkRights] = useState(false);
  // «Стрим» (Studio): 10 моментов из записи стрима, вебка сверху, игра снизу; streamAuto — сразу собрать архив
  const [streamMode, setStreamMode] = useState(false);
  const [streamAuto, setStreamAuto] = useState(true);
  /** Стрим, для которого после обработки сразу запускаем «Скачать все» (галочка на загрузке) */
  const autoAll = useRef<string | null>(null);
  /** Стрим открылся и ждёт запуска «Скачать все» — запускает эффект, когда настройки и клипы уже в состоянии */
  const [autoRun, setAutoRun] = useState<string | null>(null);
  /** Стрим, обработка которого оборвалась: «Повторить» продолжит с распознанного */
  const [retryable, setRetryable] = useState<string | null>(null);
  /** Настройки подогнаны под стрим (паузы, паразиты и наезды выключены) — следующему обычному видео вернём */
  const streamTuned = useRef(false);
  const [fromLink, setFromLink] = useState(false);
  const [job, setJob] = useState<Job | null>(null);
  const [slowHint, setSlowHint] = useState(false);
  const [recent, setRecent] = useState<RecentJob[]>([]);
  const [user, setUser] = useState<EngineUser | null>(null);
  // Лимиты тарифа от движка (видео за сутки, минуты за месяц); null — движок спит, не знаем
  const [usage, setUsage] = useState<EngineUsage | null>(null);
  // Окно регистрации: причина и что сделать после входа
  const [authAsk, setAuthAsk] = useState<{ reason: string; then?: "export" | "cover" | "all" } | null>(null);
  // Упёрлись в лимит тарифа — окно с объяснением и покупкой Pro/Studio (studio — сразу предложить Studio)
  const [paywall, setPaywall] = useState<{ title: string; text: string; studio?: boolean } | null>(null);
  const [noteHidden, setNoteHidden] = useState(false);

  const [peaks, setPeaks] = useState<number[]>(FALLBACK_PEAKS);
  const [phrases, setPhrases] = useState<Phrase[]>([]);
  const [highlights, setHighlights] = useState<Highlight[]>([]);
  const [selected, setSelected] = useState<number | "all">("all");
  const [hooks, setHooks] = useState<Record<string, string>>({});
  // Язык субтитров: оригинал или перевод (фразы перевода — отдельно, со своими правками)
  const [lang, setLang] = useState("orig");
  const [translated, setTranslated] = useState<Record<string, Phrase[]>>({});
  const [translating, setTranslating] = useState(false);
  const [langError, setLangError] = useState("");
  // Вкладки слева. «Стиль» — только на телефоне: там настройки из правой колонки тоже прячутся во вкладку,
  // чтобы под монтажом была одна панель, а не длинная лента
  const [tab, setTab] = useState<"clips" | "text" | "overlays" | "style">("clips");
  // Телефон: «Монтаж» на весь экран — превью, кнопки резки и таймлайн без прокрутки, остальное спрятано
  const [phoneEdit, setPhoneEdit] = useState(false);
  // Окно стало широким — «Стиля» среди вкладок больше нет (настройки всегда справа): возвращаемся к клипам
  useEffect(() => {
    const wide = matchMedia("(min-width: 64rem)");
    const back = () => wide.matches && setTab((k) => (k === "style" ? "clips" : k));
    wide.addEventListener("change", back);
    return () => wide.removeEventListener("change", back);
  }, []);
  // Правка субтитров: фразы текущего языка, отмена, «Вернуть как было» и сохранение правок в браузере
  const subs = useSubtitleEdits({ jobId: job?.id ?? null, lang, phrases, translated, setPhrases, setTranslated });
  const [s, setS] = useState<Settings>(DEFAULT_SETTINGS);
  // Монтаж: свои границы клипов (по id), удалённые куски и разрезы (по клипу, "all" — всё видео), отмена резки
  const [trims, setTrims] = useState<Record<number, Range>>({});
  const [cuts, setCuts] = useState<Record<string, Range[]>>({});
  const [splits, setSplits] = useState<Record<string, number[]>>({});
  const [cutUndo, setCutUndo] = useState<{ key: string; cuts: Range[]; splits: number[] }[]>([]);
  // «Холодное начало» по клипу (ключ — как у вырезок): момент исходника, который играет первым. Нет ключа — выключено
  const [colds, setColds] = useState<Record<string, Range>>({});
  const [coldPick, setColdPick] = useState(false); // выбирают фразу для тизера: щелчок по таймлайну — фраза
  // Надписи, эмодзи и стрелки поверх видео (время исходника, как у субтитров) — уходят в рендер как overlays
  const [overlays, setOverlays] = useState<Overlay[]>([]);

  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [scale, setScale] = useState(1);
  const [render, setRender] = useState<RenderState | null>(null);
  const [batch, setBatch] = useState<Batch | null>(null);
  const batchStop = useRef(false); // «Остановить»: текущий клип доделается, следующие не начнутся
  const batchRun = useRef(0); // номер сборки: прежняя (другой проект) окно новой не трогает
  // Ушли из редактора (Назад, переход по ссылке) — сборка дальше не идёт и машину не держит
  useEffect(
    () => () => {
      batchRun.current++;
    },
    [],
  );

  const videoRef = useRef<HTMLVideoElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const timelineRef = useRef<HTMLDivElement>(null);
  const previewBox = useRef<HTMLDivElement>(null);
  // Ошибка на экране загрузки стоит под формой ссылки — на невысоком экране она за краем: докручиваем к ней
  const uploadStatus = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error && stage === "upload") uploadStatus.current?.scrollIntoView({ block: "nearest" });
  }, [error, stage]);
  // Выбранная надпись — общая для кадра и вкладки «Надписи»; сами надписи хранятся в браузере по проекту
  const ov = useOverlays(job?.id ?? null, overlays, setOverlays);

  // Проект сохраняется (src/lib/project-save.ts): правки — в браузер сразу и на сервер с задержкой
  const savedFor = useRef<string | null>(null); // правки какого проекта в редакторе — до открытия не сохраняем
  const baseline = useRef(false); // следующий снимок — «как открыли» (точка отсчёта): его не пишем
  const lastSaved = useRef(""); // последний снимок (JSON): без изменений не пишем
  const hasSaved = useRef(false); // у проекта есть сохранение: правки субтитров — только из него
  const savedSubs = useRef<Record<string, SubsEntry>>({}); // правки субтитров языков, которые ещё не открывали
  const engineHooks = useRef(new Set<string>()); // заголовки движка («ключ\nтекст») — это не свои хуки
  const pendingLang = useRef<string | null>(null); // язык из сохранения: откроем, когда редактор встанет
  const serverRev = useRef<Record<string, number>>({}); // версия сервера, поверх которой сохраняем, — по проекту
  const pending = useRef<Record<string, string>>({}); // ещё не дошло до сервера: проект → снимок
  const inflight = useRef(new Set<string>()); // запрос на сервер уже идёт — второй с той же версией дал бы конфликт
  const blocked = useRef(new Set<string>()); // конфликт: не пишем, пока человек не решит
  const openSeq = useRef(0); // открытие проекта: применяется только последнее (двойной щелчок, медленная сеть)
  const localTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const serverTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  // Проект изменили в другой вкладке или на другом устройстве: версия сервера — показываем выбор
  const [conflict, setConflict] = useState<{ id: string; rev: number; state: unknown } | null>(null);
  const [opening, setOpening] = useState(false); // открываем проект (с движка и правки) — экран ждёт
  const [found, setFound] = useState(false); // экран «Нашли N рилсов»: сразу после обработки и по «Все клипы»

  const set = useCallback((patch: Partial<Settings>) => setS((prev) => ({ ...prev, ...patch })), []);
  const vars = useMemo(() => captionVars(s.accent, s.textColor), [s.accent, s.textColor]);

  // Лимиты тарифа: машина спит — не будим, строку «осталось минут» просто не покажем
  const loadUsage = useCallback(() => {
    engineUsage()
      .then(setUsage)
      .catch(() => {});
  }, []);

  // Проверяем, запущен ли движок
  const loadEngine = useCallback(() => {
    engineHealth(setWake).then(async (h) => {
      setEngineOk(Boolean(h?.ok));
      if (!h?.ok && !SANDBOX) return; // свой движок не запущен — гостя заранее не заводим
      try {
        // План знаем и пока машина спит: сессию выдаёт сайт, а peekEngine её уже получил. Иначе платный
        // видел бы водяной знак Free и «Убрать в Pro», пока движок не проснётся
        setUser((await engineSession()).user);
        if (!h?.ok || h.asleep) return; // машина спит — проекты и лимиты покажем, когда проснётся
        loadUsage();
        setRecent(await listJobs());
      } catch {
        // список проектов не критичен
      }
    });
  }, [loadUsage]);
  const checkEngine = useCallback(() => {
    setEngineOk(null);
    loadEngine();
  }, [loadEngine]);
  const retrySetup = useCallback(() => {
    setEngineOk(null);
    wakeEngine({ retry: true, onState: setWake }).then((ok) => (ok ? loadEngine() : setEngineOk(false)));
  }, [loadEngine]);
  // Машина спит: недавние проекты — по кнопке (она будит движок)
  const wakeForRecent = useCallback(() => {
    wakeEngine().then(async (ok) => {
      if (!ok) return setEngineOk(false); // лимит или ошибка — покажем причину вместо «онлайн»
      try {
        setUser((await engineSession()).user);
        loadUsage();
        setRecent(await listJobs());
      } catch {
        // список проектов не критичен
      }
    });
  }, [loadUsage]);
  // Пробуждение не удалось (лимит или движок не запустился) — при загрузке, по ссылке или при экспорте:
  // показываем причину и кнопку повтора, а не «движок онлайн»
  useEffect(
    () =>
      SANDBOX
        ? subscribeWake((st) => {
            setWake(st);
            if (st.state === "failed" || st.state === "quota") setEngineOk(false);
          })
        : undefined,
    [],
  );
  // Сырые подробности сбоя (ответ Vercel, лог установки) — нам в консоль, а человеку — понятный текст
  useEffect(() => {
    if ((wake?.state === "failed" || wake?.state === "quota" || wake?.state === "unavailable") && wake.detail) {
      console.warn(`[engine] ${wake.state}:`, wake.detail);
    }
  }, [wake]);
  useEffect(loadEngine, [loadEngine]);

  useEffect(() => {
    return () => {
      if (videoUrl?.startsWith("blob:")) URL.revokeObjectURL(videoUrl);
    };
  }, [videoUrl]);

  // Vercel Sandbox: пока человек активен или идёт обработка — продлеваем сеанс машины. Отошёл — пусть уснёт
  // (так бережём бесплатный лимит). Вернулся к проекту, а машина спит — будим и заново открываем видео.
  const live = useRef({ stage, busy: false, jobId: "", engineVideo: false });
  useEffect(() => {
    live.current = {
      stage,
      busy:
        stage === "uploading" ||
        stage === "processing" ||
        render?.status === "queued" ||
        render?.status === "rendering" ||
        Boolean(batch?.running),
      jobId: job?.id ?? "",
      engineVideo: Boolean(videoUrl && !videoUrl.startsWith("blob:")),
    };
  }, [stage, render?.status, batch?.running, job?.id, videoUrl]);
  useEffect(() => {
    if (!SANDBOX) return;
    let last = Date.now();
    let checking = false;
    const tick = async () => {
      const now = live.current;
      // Скрытая вкладка сама машину не держит — но пока идёт работа (загрузка, обработка, рендер), продлеваем и в фоне
      if (checking || (!now.busy && document.visibilityState !== "visible")) return;
      if (!now.busy && Date.now() - last > 5 * 60_000) return;
      if (now.stage === "upload") return; // на экране загрузки машину разбудит само действие
      checking = true;
      try {
        const st = await peekEngine();
        if (st.state === "asleep" && (await wakeEngine())) {
          const cur = live.current;
          if (cur.engineVideo && cur.jobId) setVideoUrl(`${sourceUrl(cur.jobId)}&w=${Date.now()}`);
        }
      } finally {
        checking = false;
      }
    };
    const bump = () => {
      const idle = Date.now() - last > 5 * 60_000;
      last = Date.now();
      if (idle) tick();
    };
    const onVisible = () => document.visibilityState === "visible" && bump();
    const timer = setInterval(tick, 150_000);
    window.addEventListener("pointerdown", bump);
    window.addEventListener("keydown", bump);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      window.removeEventListener("pointerdown", bump);
      window.removeEventListener("keydown", bump);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  /** Пользователь из свежей сессии: план могли сменить (оплатил в другой вкладке), а загрузка берёт свежий токен */
  async function syncUser() {
    try {
      const u = (await engineSession()).user;
      setUser(u);
      return u;
    } catch {
      return user;
    }
  }

  /** Упёрлись в лимит: гостю — регистрация, Free и Pro — тариф побольше, в Studio — просто объяснение */
  function limitHit(text: string, action: "auth" | "buy" | null) {
    if (action === "auth") setAuthAsk({ reason: text });
    else if (action === "buy") setPaywall({ title: t.limitTitle, text });
    else setError(text);
  }

  /**
   * Лимиты тарифа — до загрузки, чтобы гигабайты не ехали на сервер ради отказа: видео за сутки, длина
   * и минуты за месяц (длину файла узнаём в браузере). true — упёрлись, причину уже показали.
   * Лимиты узнать не вышло — решит сам движок; движок не проснулся — бросаем ошибку.
   */
  async function overLimit(file?: File, stream = false) {
    // Не проснулся — дальше не идём: загрузка будила бы машину второй раз, и отказа пришлось бы ждать дважды
    if (!(await wakeEngine())) throw new Error(t.engineOffPublicTitle);
    const u = await engineUsage().catch(() => null);
    if (!u) return false;
    setUsage(u);
    const { plan, day, month } = u;
    if (day.cap != null && day.used >= day.cap) {
      const action = plan === "guest" ? "auth" : plan === "free" || plan === "pro" ? "buy" : null;
      limitHit(t.limitDay(plan, day.cap, day.resetsInHours), action);
      return true;
    }
    const sec = file ? await fileDuration(file) : null;
    // Стрим — до STREAM_MAX_MINUTES, в минуты месяца идёт четверть длины (как в движке)
    const billed = sec && stream ? sec * STREAM_MINUTE_RATE : sec;
    if (stream && sec && sec > STREAM_MAX_MINUTES * 60 + 5) {
      limitHit(t.streamTooLong, null);
      return true;
    }
    // maxVideoMinutes 0 — длина не ограничена (движок на своём компьютере)
    if (!stream && sec && u.maxVideoMinutes && sec > u.maxVideoMinutes * 60 + 5) {
      limitHit(t.limitLength(plan, u.maxVideoMinutes), plan === "free" ? "buy" : null);
      return true;
    }
    if (month.capMinutes != null) {
      const left = Math.max(0, month.capMinutes - month.usedMinutes);
      // По ссылке длину узнаем только после скачивания — тогда не пускаем, лишь когда минут не осталось совсем
      if (left <= 0 || (billed && billed > left * 60 + 5)) {
        const date = resetDay(month.resetsAt, t.dateLocale);
        const video = billed ? Math.ceil(billed / 60) : null;
        limitHit(t.limitMonth(plan, month.capMinutes, Math.floor(left), video, date), plan === "pro" ? "buy" : null);
        return true;
      }
    }
    return false;
  }

  /** Движок отказал. 403/429 — лимит гостя или тарифа: текст движка уже про план, добавляем выход из него */
  async function refused(e: unknown, fallback: string) {
    const msg = e instanceof Error ? e.message : fallback;
    const status = e instanceof EngineError ? e.status : 0;
    const who = await syncUser();
    if ((status === 403 || status === 429) && who?.anon) limitHit(msg, "auth");
    else if (status === 429 && (who?.plan === "free" || who?.plan === "pro")) limitHit(msg, "buy");
    else setError(msg);
  }

  async function acceptFile(file: File | undefined) {
    if (!file) return;
    if (!file.type.startsWith("video/")) {
      setError(t.errNotVideo);
      return;
    }
    setError("");
    setRetryable(null);
    setFromLink(false);
    setVideoUrl(URL.createObjectURL(file));
    setFileName(file.name);
    setStage("uploading");
    setUploadP(0);
    try {
      if (await overLimit(file, streamMode)) {
        setStage("upload");
        setVideoUrl(null);
        return;
      }
      extractPeaks(file).then((p) => p && setPeaks(p));
      const { id } = await uploadVideo(file, setUploadP, streamMode ? "stream" : undefined);
      autoAll.current = streamMode && streamAuto ? id : null;
      trackGoal("upload");
      syncUser();
      setStage("processing");
      pollJob(id);
    } catch (e) {
      setStage("upload");
      setVideoUrl(null);
      refused(e, t.errUpload);
    }
  }

  /** Видео по ссылке: движок скачивает сам, дальше — как обычный файл */
  async function acceptLink(e: React.FormEvent) {
    e.preventDefault();
    const url = link.trim();
    if (!/^https?:\/\/\S+$/i.test(url)) {
      setError(t.errLinkFormat);
      return;
    }
    // YouTube не пускает облачные серверы («подтвердите, что вы не бот») — не будим машину зря, сразу говорим, что делать
    if (/^https?:\/\/([a-z0-9-]+\.)*(youtube\.com|youtu\.be|youtube-nocookie\.com)(\/|$)/i.test(url)) {
      setError(t.errLinkYoutube);
      return;
    }
    if (!linkRights) {
      setError(t.errLinkRights);
      return;
    }
    setError("");
    setRetryable(null);
    setVideoUrl(null);
    setFileName(url);
    setFromLink(true);
    setStage("processing");
    try {
      if (await overLimit(undefined, streamMode)) {
        setStage("upload");
        return;
      }
      const { id } = await createJobFromUrl(url, linkRights, streamMode ? "stream" : undefined);
      autoAll.current = streamMode && streamAuto ? id : null;
      trackGoal("upload");
      syncUser();
      pollJob(id, true);
    } catch (err) {
      setStage("upload");
      refused(err, t.errLinkAdd);
    }
  }

  /** «Стрим» — в Studio (и у создателя): остальным — окно тарифа. Тариф могли сменить в другой вкладке — сверяемся */
  async function pickStream() {
    let u = user;
    if (!canStream(u)) {
      const fresh = await engineSession(true).catch(() => null);
      if (fresh) {
        setUser(fresh.user);
        u = fresh.user;
      }
    }
    if (!canStream(u)) {
      setPaywall({ title: t.streamPaywallTitle, text: t.streamPaywallText, studio: true });
      return;
    }
    setError("");
    setStreamMode(true);
  }

  /** «Повторить» стрим: исходник и распознанное лежат на движке — обработка продолжится с того же места */
  async function retryStream(id: string) {
    setError("");
    setRetryable(null);
    setFromLink(true); // исходник уже у движка — превью берём у него
    setStage("processing");
    try {
      await retryJob(id);
      autoAll.current = streamAuto ? id : null;
      pollJob(id, true);
    } catch (e) {
      setStage("upload");
      refused(e, t.errProcessing);
    }
  }

  /** saved — правки из сохранённого проекта (null — новый проект или правок нет), base — их версия на сервере */
  function openReady(j: Job, saved: SavedProject | null = null, base = 0) {
    const hl = j.highlights ?? [];
    savedFor.current = j.id;
    baseline.current = true;
    setFound(false);
    lastSaved.current = "";
    hasSaved.current = Boolean(saved);
    savedSubs.current = saved?.subs ?? {};
    serverRev.current[j.id] = base;
    engineHooks.current = new Set(hl.map((h) => `orig:${h.id}\n${h.title}`));
    pendingLang.current = saved && saved.lang !== "orig" ? saved.lang : null;
    setSaveStatus("idle");
    setConflict(null);
    // Надписи useOverlays берёт из браузера сам, как только сменится проект, — кладём туда сохранённые
    // (тот же проект заново — хук браузер не перечитает: тогда ставим их сами ниже)
    const savedOverlays = saved ? primeOverlays(j.id, saved.overlays) : null;
    // Ссылка на проект: обновили страницу, открыли с закладки или с другого устройства — снова он.
    // Открыли из списка — новая запись истории: «Назад» вернёт к списку
    const target = `/app?job=${j.id}`;
    if (window.location.pathname + window.location.search !== target) {
      if (new URLSearchParams(window.location.search).has("job")) window.history.replaceState(null, "", target);
      else window.history.pushState(null, "", target);
    }
    setJob(j);
    setNoteHidden(false);
    // С сохранёнными правками; проект сохранён без правок субтитров — старая запись браузера их не вернёт
    setPhrases(subs.adopt(j.id, "orig", j.phrases ?? [], saved ? (saved.subs.orig ?? null) : undefined));
    setHighlights(hl);
    setHooks({ ...Object.fromEntries(hl.map((h) => [`orig:${h.id}`, h.title])), ...saved?.hooks });
    setLang("orig");
    setTranslated({});
    setTrims(saved ? Object.fromEntries(Object.entries(saved.trims).map(([k, r]) => [Number(k), r])) : {});
    setCuts(saved?.cuts ?? {});
    setSplits(saved?.splits ?? {});
    setCutUndo([]);
    setColds(saved?.colds ?? {});
    setColdPick(false);
    setOverlays(savedOverlays ?? (job?.id === j.id ? overlays : [])); // надписи — свои у каждого проекта
    const sel = saved?.selected;
    setSelected(sel != null && (sel === "all" || hl.some((h) => h.id === sel)) ? sel : hl.length ? hl[0].id : "all");
    if (j.peaks?.length) setPeaks(j.peaks);
    // В кадре двое и стоят не вплотную — сразу «экран пополам» (субтитры на стыке); иначе — обычный кадр.
    // Сохранённый «пополам», который тут невозможен (двое слишком близко), — тоже обычный кадр, субтитры — на место
    const pair = Boolean(j.speakers && j.speakers.length >= 2 && splitApart(j.speakers[0], j.speakers[1], j.width ?? 1920));
    const plainY = (aspect: Aspect) => (aspect === "16:9" ? 84 : aspect === "1:1" ? 78 : 68);
    const stream = j.mode === "stream";
    if (saved) {
      const r = restoreSettings(saved.settings);
      streamTuned.current = stream;
      // «Пополам» без пары и «вебка + игра» без вебки — обычный кадр, субтитры со стыка — на обычное место
      setS(
        (r.layout === "split" && !pair) || (r.layout === "stream" && !j.facecam)
          ? { ...r, layout: "single", captionY: r.captionY === 50 || r.captionY === STREAM_CAPTION_Y ? plainY(r.aspect) : r.captionY }
          : r,
      );
    } else if (stream) {
      // Стрим: вебка нашлась — «вебка сверху, игра снизу» (субтитры на стыке), нет — вся игра на размытом фоне.
      // Паузы и «паразиты» не режем (игра звучит и без слов), наезды не нужны; хук — да
      streamTuned.current = true;
      setS((prev) => {
        const look: Partial<Settings> = j.facecam
          ? { layout: "stream", aspect: "9:16", captionY: STREAM_CAPTION_Y, frameScale: 1 }
          : { layout: "single", frameScale: 0, captionY: plainY(prev.aspect) };
        return { ...prev, ...look, removePauses: false, removeFillers: false, zoom: false, hookOn: true };
      });
    } else {
      // Прошлым был стрим — его особые настройки обычному видео не нужны
      const tuned = streamTuned.current;
      streamTuned.current = false;
      setS((prev) => {
        const base: Settings = tuned
          ? {
              ...prev,
              removePauses: DEFAULT_SETTINGS.removePauses,
              removeFillers: DEFAULT_SETTINGS.removeFillers,
              zoom: DEFAULT_SETTINGS.zoom,
              frameScale: DEFAULT_SETTINGS.frameScale,
            }
          : prev;
        return pair
          ? { ...base, layout: "split", captionY: base.aspect === "16:9" ? 84 : 50 }
          : base.layout === "split" || base.layout === "stream"
            ? { ...base, layout: "single", captionY: plainY(base.aspect) }
            : base;
      });
    }
    setStage("editor");
  }

  async function openRecent(r: { id: string }) {
    const seq = ++openSeq.current;
    flushSave();
    setError("");
    setOpening(true);
    try {
      // Проект — с движка, правки — с сервера сайта или из браузера (что новее). Правки не узнали — не открываем:
      // пустой проект затёр бы их первой же правкой
      const [j, saved] = await Promise.all([getJob(r.id), restoreProject(r.id)]);
      if (seq !== openSeq.current) return; // пока грузили, открыли другой проект или ушли
      setVideoUrl(sourceUrl(r.id));
      setFileName(j.name);
      openReady(j, saved?.state ?? null, saved?.base ?? 0);
      // В браузере правки, которые не успели дойти до сервера, — досылаем
      if (saved?.push) {
        pending.current[r.id] = JSON.stringify(saved.state);
        void pushSave(r.id);
      }
    } catch (e) {
      if (seq !== openSeq.current) return;
      // Проекта больше нет — и ссылка на него не нужна; сбой сети — ссылку оставляем: обновят страницу — откроется
      if (e instanceof EngineError && e.status === 404) window.history.replaceState(null, "", "/app");
      setError(e instanceof RestoreError ? t.errRestore : e instanceof Error ? e.message : t.errOpen);
    } finally {
      if (seq === openSeq.current) setOpening(false);
    }
  }

  async function removeRecent(r: RecentJob) {
    if (!window.confirm(t.deleteConfirm(r.name))) return;
    try {
      await deleteJob(r.id);
      dropProject(r.id); // и сохранённые правки
      setRecent((list) => list.filter((x) => x.id !== r.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : t.errDelete);
    }
  }

  /** fromEngine — видео скачал движок: исходник для превью берём у него */
  function pollJob(id: string, fromEngine = false) {
    const started = Date.now();
    let fails = 0;
    const tick = async () => {
      try {
        const j = await getJob(id);
        fails = 0;
        setJob(j);
        if (j.name) setFileName(j.name); // у видео по ссылке название приходит после скачивания
        setSlowHint(j.stage === "transcribe" && j.progress < 0.1 && Date.now() - started > 12000);
        if (j.status === "error") {
          setError(j.error || t.errProcessing);
          setRetryable(j.mode === "stream" ? j.id : null);
          setStage("upload");
          loadUsage(); // минуты за отказ или сбой движок вернул
          return;
        }
        if (j.status === "ready") {
          trackGoal("processed");
          if (fromEngine) setVideoUrl(sourceUrl(j.id));
          openReady(j);
          // Стрим с галочкой «Сразу собрать» — «Скачать все» запустит эффект, когда проект откроется
          if (autoAll.current === j.id && j.highlights?.length) {
            autoAll.current = null;
            setAutoRun(j.id);
          } else if ((j.highlights?.length ?? 0) > 1) setFound(true); // несколько рилсов — сразу показываем все
          return;
        }
      } catch (e) {
        // Проект пропал (машина потеряла его) или движок долго не отвечает — говорим честно, а не крутим вечно
        if ((e instanceof EngineError && e.status === 404) || ++fails > 90) {
          setError(e instanceof EngineError && e.status === 404 ? e.message : t.errEngineLost);
          setStage("upload");
          return;
        }
      }
      setTimeout(tick, fails ? 2000 : 1000);
    };
    tick();
  }

  /* ——— Текущий клип ——— */
  const clip = selected === "all" ? undefined : highlights.find((h) => h.id === selected);
  const clipIndex = clip ? highlights.indexOf(clip) : -1; // место в подборке (сильнейший — 0); всё видео — -1
  /** Границы клипа: обрезанные в «Монтаже» или найденные движком — их видят превью, субтитры и экспорт */
  const clipRange = (h: Highlight): Range => trims[h.id] ?? { start: h.start, end: h.end };
  const range: Range = clip ? clipRange(clip) : { start: 0, end: duration || job?.duration || 0 };
  const cutKey = String(selected);
  const ownCuts = cuts[cutKey];
  const clipCuts = useMemo(() => normCuts(ownCuts, range.start, range.end), [ownCuts, range.start, range.end]);
  const clipPhrases = useMemo(
    () => phrases.filter((p) => p.end > range.start && p.start < range.end),
    [phrases, range.start, range.end],
  );
  const intervals = useMemo(
    () => clipIntervals(clipPhrases, { start: range.start, end: range.end }, s.removePauses, s.removeFillers, clipCuts, job?.sound),
    [clipPhrases, range.start, range.end, s.removePauses, s.removeFillers, clipCuts, job?.sound],
  );
  const outTotal = mapTime(range.end, intervals);
  // Free: из видео можно скачать exportLimit клипов — как считает движок (clip_key в app.py)
  const exportLimit = job?.exportLimit ?? null;
  const exported = job?.exported ?? [];
  const lockedFor = (a: number, b: number) =>
    exportLimit != null && exported.length >= exportLimit && !exported.includes(clipKey(a, b));
  const lockedNow = lockedFor(range.start, range.end);
  const outNow = mapTime(time, intervals);
  // Зум таймлайна: окно по клипу (или весь ролик), щипок и Ctrl + колесо — свой зум (TimelineZoom.tsx)
  const tlZoom = useTimelineZoom(duration, clip ? range : null, cutKey, time, playing);
  const viewportRef = useRef<HTMLDivElement>(null);
  const pinching = useZoomGestures(viewportRef, tlZoom, duration);
  // Клип на волне подсвечен без вырезанных кусков — они поверх волны штриховкой
  const waveLit = useMemo(
    (): [number, number][] =>
      clip && duration ? subtractCuts([range], clipCuts).map((r): [number, number] => [r.start / duration, r.end / duration]) : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- range меняется только вместе с краями
    [clip, duration, range.start, range.end, clipCuts],
  );

  // Фразы субтитров: оригинал или перевод; вырезки паузы/паразитов всегда считаются по оригиналу
  const captionPhrases = useMemo(() => {
    const src = lang === "orig" ? phrases : (translated[lang] ?? phrases);
    return src.filter((p) => p.end > range.start && p.start < range.end);
  }, [lang, phrases, translated, range.start, range.end]);

  // Паразиты не показываем в субтитрах, если их вырезаем
  const shownPhrases = useMemo(
    () =>
      s.removeFillers
        ? captionPhrases
            .map((p) => ({ ...p, words: p.words.filter((w) => !w.filler) }))
            .filter((p) => p.words.length > 0)
        : captionPhrases,
    [captionPhrases, s.removeFillers],
  );
  const activeIdx = shownPhrases.findIndex(
    (p) => time >= p.words[0].start && time < p.words[p.words.length - 1].end + 0.3,
  );
  const active = activeIdx >= 0 ? shownPhrases[activeIdx] : undefined;
  const activeWord = active ? active.words.findIndex((w) => time >= w.start && time < w.end) : -1;
  const speaking = clipPhrases.some((p) =>
    p.words.some((w) => !w.filler && time >= w.start - 0.05 && time < w.end + 0.1),
  );
  // Где в видео говорят (на языке субтитров) — полоска под волной таймлайна; фразы с паузой до 0,6 с сливаются
  const speechSpans = useMemo(() => {
    const src = lang === "orig" ? phrases : (translated[lang] ?? phrases);
    const spans = src
      .filter((p) => p.words.length > 0)
      .map((p): Range => ({ start: p.words[0].start, end: p.words[p.words.length - 1].end }))
      .sort((a, b) => a.start - b.start);
    const out: Range[] = [];
    for (const r of spans) {
      const last = out[out.length - 1];
      if (last && r.start - last.end <= 0.6) last.end = Math.max(last.end, r.end);
      else out.push({ ...r });
    }
    return out;
  }, [lang, phrases, translated]);
  // Клип продлили туда, где никто не говорит (заставка, музыка): субтитров там не будет — панель монтажа скажет об этом
  const silentAdds = useMemo(() => {
    if (!clip) return [];
    const added: Range[] = [
      { start: range.start, end: Math.min(clip.start, range.end) },
      { start: Math.max(clip.end, range.start), end: range.end },
    ];
    return added.filter(
      (r) => r.end - r.start >= 1 && !captionPhrases.some((p) => p.words.some((w) => w.end > r.start && w.start < r.end)),
    );
  }, [clip, range.start, range.end, captionPhrases]);
  const hookKey = `${lang}:${selected}`;
  const hookText = hooks[hookKey] ?? "";
  // Три хука на выбор: из обработки (нейросеть) или по кнопке «Ещё 3 варианта». Только для языка видео:
  // варианты пишутся на нём, к переведённым субтитрам не подходят
  const [ideas, setIdeas] = useState<Record<string, HookIdea[]>>({});
  const [ideasBusy, setIdeasBusy] = useState(false);
  const [ideasError, setIdeasError] = useState<{ key: string; text: string } | null>(null); // ошибка — у своего клипа
  const ideasKey = job && clip ? `${job.id}:${clip.id}` : "";
  const clipIdeas: HookIdea[] | null = !clip
    ? null
    : (ideas[ideasKey] ??
      (clip.hooks?.length === 3 ? clip.hooks.map((text, i) => ({ kind: HOOK_KINDS[i], text })) : null));
  async function moreIdeas() {
    if (!job || !clip || ideasBusy) return;
    setIdeasBusy(true);
    setIdeasError(null);
    try {
      const { hooks: got } = await hookIdeas(job.id, range.start, range.end);
      setIdeas((m) => ({ ...m, [ideasKey]: got }));
    } catch (e) {
      setIdeasError({ key: ideasKey, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setIdeasBusy(false);
    }
  }

  /* ——— Темп и «Холодное начало» ——— */
  const speed = Math.min(Math.max(s.speed || 1, 1), 1.5);
  const coldStored = colds[cutKey] ?? null;
  const accents = job?.plan?.accents;
  // Подбор моментов — только пока «Холодное начало» включено: в режиме «всё видео» слов тысячи
  const coldOn = Boolean(coldStored);
  const coldSugs = useMemo(
    () => (coldOn ? coldSuggestions(clipPhrases, intervals, accents ?? [], s.removeFillers) : []),
    [coldOn, clipPhrases, intervals, accents, s.removeFillers],
  );
  // Свой момент мог уйти из клипа (обрезали край, вырезали кусок) — тогда тизер из самого сильного момента
  const coldRange = useMemo(() => {
    if (!coldStored) return null;
    const fit = fitCold(coldStored, intervals);
    return fit ?? (coldSugs[0] ? { start: coldSugs[0].start, end: coldSugs[0].end } : null);
  }, [coldStored, intervals, coldSugs]);
  // Куски тизера (без вырезанного внутри) и его длина в готовом видео при обычной скорости
  const teaser = useMemo(() => coldParts(coldRange, intervals), [coldRange, intervals]);
  const teaserLen = teaser.reduce((acc, r) => acc + r.end - r.start, 0);
  // Фразы клипа для «выбрать фразу» — на языке субтитров; молнией помечены самые сильные моменты
  const coldPhrases = useMemo<ColdPhrase[]>(() => {
    if (!coldPick) return [];
    const top = coldSugs.slice(0, 3);
    // Слово в клипе, если его середина осталась (как считает подбор моментов): вырезанную фразу не предлагаем
    const kept = (w: { start: number; end: number }) =>
      intervals.some((r) => (w.start + w.end) / 2 >= r.start && (w.start + w.end) / 2 <= r.end);
    return shownPhrases
      .map((p) => {
        const ws = p.words.filter(kept);
        if (!ws.length) return null;
        const start = ws[0].start;
        const end = ws[ws.length - 1].end;
        return {
          start,
          end,
          text: ws.map((w) => w.text).join(" "),
          strong: top.some((c) => c.start < end && c.end > start),
        };
      })
      .filter((p): p is ColdPhrase => p !== null);
  }, [coldPick, coldSugs, shownPhrases, intervals]);
  const coldView = useMemo<ColdView | null>(() => {
    if (!coldStored) return null;
    const nth = coldRange ? coldSugs.findIndex((c) => Math.abs(c.start - coldRange.start) < 0.05 && Math.abs(c.end - coldRange.end) < 0.05) : -1;
    // Подпись момента — текст субтитров (на выбранном языке), который в нём звучит
    const text = coldRange
      ? shownPhrases
          .flatMap((p) => p.words)
          .filter((w) => w.start < coldRange.end && w.end > coldRange.start)
          .map((w) => w.text)
          .join(" ")
      : "";
    return {
      range: coldRange && { ...coldRange, text },
      nth: nth + 1,
      count: coldSugs.length,
      picking: coldPick,
      phrases: coldPhrases,
    };
  }, [coldStored, coldRange, coldSugs, coldPick, coldPhrases, shownPhrases]);

  const faceX = clip?.faceX ?? job?.faceX ?? null;
  const faceY = clip?.faceY ?? job?.faceY ?? null;
  // Кадр 9:16 и куда наезжает зум (на лицо), — та же математика, что в render.py
  const canvas = CANVAS[s.aspect];
  const { objectPosition, aim, frame, faceOut, follow } = useMemo(() => {
    const sw = job?.width ?? 1920;
    const sh = job?.height ?? 1080;
    const r = canvas.w / canvas.h;
    // Окно исходника: от «заполнить кадр» до «целиком» — та же формула, что frame_window в render.py
    const k = s.frameScale;
    const fillW = sw / sh > r ? sh * r : sw;
    const fillH = sw / sh > r ? sh : sw / r;
    const cw = fillW + (sw - fillW) * (1 - k);
    const ch = fillH + (sh - fillH) * (1 - k);
    const frame =
      cw / ch >= r
        ? { w: 1, h: Math.min(1, (canvas.w * ch) / cw / canvas.h) }
        : { w: Math.min(1, (canvas.h * cw) / ch / canvas.w), h: 1 };
    const auto = s.autoCrop && faceX != null;
    const points = job?.track?.points ?? [];
    const follow = auto && points.length > 1 && sw - cw > 2; // как в render.py: без лица кадр не ведём
    const cx = auto ? Math.min(Math.max(faceX! * sw - cw / 2, 0), sw - cw) : ((sw - cw) * s.cropX) / 100;
    // Слежение: кадр ведёт спикера; путь считался для окна 9:16 — пересчитываем под текущее окно
    const p = follow ? retarget(trackAt(time, points), trackFrac(sw, sh), cw / sw) : sw - cw < 1 ? 0.5 : cx / (sw - cw);
    // По вертикали окно держит лицо, если есть запас (вертикальное видео в горизонтальном кадре)
    const cy = faceY != null && sh - ch > 2 ? Math.min(Math.max(faceY * sh - ch * 0.42, 0), sh - ch) : (sh - ch) / 2;
    const py = sh - ch > 0.5 ? cy / (sh - ch) : 0.5;
    const fyRaw = ((faceY ?? 0.38) * sh - cy) / ch;
    // Наезд — на лицо (zoom_focus в render.py): где лицо в кадре (fx, fy) и куда встаёт при наезде (gx, gy).
    // При слежении кадр сам держит лицо около центра
    const fx = auto && !follow ? Math.min(Math.max((faceX! * sw - cx) / cw, 0), 1) : 0.5;
    const fy = Math.min(Math.max(fyRaw, 0), 1);
    const gy = k < 0.999 ? Math.min(Math.max(fy, 0.05), 0.95) : Math.min(Math.max(fy, 0.2), 0.7);
    // Где лицо в готовом кадре — по нему хук обходит лицо (как в render.py)
    const faceOut = faceY == null ? null : (1 - frame.h) / 2 + fyRaw * frame.h;
    return { objectPosition: `${p * 100}% ${py * 100}%`, aim: { fx, fy, gx: 0.5, gy }, frame, faceOut, follow };
  }, [s.autoCrop, s.cropX, s.frameScale, faceX, faceY, job?.width, job?.height, job?.track, time, canvas]);

  /* ——— Звук превью: эффекты через WebAudio, музыка через <audio> ——— */
  const audioCtx = useRef<AudioContext | null>(null);
  const sfxBus = useRef<AudioNode | null>(null);
  const sfxDecoder = useRef<OfflineAudioContext | null>(null);
  const sfxBuffers = useRef<Record<string, AudioBuffer>>({});
  const sfxLoading = useRef<Set<string>>(new Set());
  const sfxVoices = useRef<Set<{ src: AudioBufferSourceNode; gain: GainNode }>>(new Set());
  const musicRef = useRef<HTMLAudioElement>(null);
  const sfxKit = job?.sfxKit;

  /** Подгружаем сэмплы (один раз на звук) — сразу, как стало известно, какие прозвучат, а не после Play.
   *  Декодирует офлайн-контекст: ему не нужен клик пользователя. */
  const loadSfx = useCallback(
    (names: string[]) => {
      if (!sfxKit) return;
      sfxDecoder.current ??= new OfflineAudioContext(2, 1, 44100);
      const dec = sfxDecoder.current;
      for (const name of names) {
        const sample = sfxKit.samples[name];
        if (!sample || sfxLoading.current.has(name)) continue;
        sfxLoading.current.add(name);
        fetch(sfxUrl(name, sample.sha))
          .then((r) => {
            if (!r.ok) throw new Error(String(r.status));
            return r.arrayBuffer();
          })
          .then((b) => dec.decodeAudioData(b))
          .then((buf) => {
            sfxBuffers.current[name] = buf;
          })
          .catch(() => sfxLoading.current.delete(name));
      }
    },
    [sfxKit],
  );

  /** Контекст воспроизведения — по клику Play. Эффекты идут через лимитер, как alimiter в движке. */
  const ensureAudio = useCallback(() => {
    if (!audioCtx.current) {
      const ctx = new AudioContext();
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -3;
      limiter.knee.value = 0;
      limiter.ratio.value = 20;
      limiter.attack.value = 0.002;
      limiter.release.value = 0.08;
      limiter.connect(ctx.destination);
      audioCtx.current = ctx;
      sfxBus.current = limiter;
    }
    audioCtx.current.resume().catch(() => {});
  }, []);

  /** Звук в момент at (часы AudioContext); offset — сколько секунд сэмпла пропустить */
  const playSfx = useCallback((e: ClipSfx3, at: number, offset: number) => {
    const ctx = audioCtx.current;
    const bus = sfxBus.current;
    const buf = sfxBuffers.current[e.type];
    if (!ctx || !bus || !buf || offset >= buf.duration) return;
    const src = ctx.createBufferSource();
    const gain = ctx.createGain();
    gain.gain.value = e.gain;
    src.buffer = buf;
    src.playbackRate.value = e.rate;
    src.connect(gain).connect(bus);
    const voice = { src, gain };
    sfxVoices.current.add(voice);
    src.onended = () => sfxVoices.current.delete(voice);
    src.start(at, offset);
  }, []);

  /** Пауза, перемотка, новый круг клипа: гасим звучащие и отменяем запланированные — коротко, без щелчка */
  const stopSfx = useCallback(() => {
    const ctx = audioCtx.current;
    for (const { src, gain } of sfxVoices.current) {
      try {
        if (ctx) {
          gain.gain.setTargetAtTime(0, ctx.currentTime, 0.01);
          src.stop(ctx.currentTime + 0.05);
        } else src.stop();
      } catch {
        // уже остановлен
      }
    }
    sfxVoices.current.clear();
  }, []);

  // Музыка: играет вместе с видео. Движок ускоряет её вместе с клипом (темп, не высоту) — и превью так же
  useEffect(() => {
    const m = musicRef.current;
    if (!m) return;
    m.defaultPlaybackRate = speed;
    m.playbackRate = speed;
    m.preservesPitch = true;
    if (playing && s.music) m.play().catch(() => {});
    else m.pause();
  }, [playing, s.music, speed]);

  // …и плавно становится тише, когда человек говорит
  useEffect(() => {
    const m = musicRef.current;
    if (!m) return;
    const base = (s.musicVolume / 100) * 0.5;
    const target = speaking ? base * 0.22 : base; // как duck в движке
    m.volume = Math.min(1, Math.max(0, m.volume + (target - m.volume) * 0.35));
  }, [speaking, s.musicVolume, time]);

  // Звук самого видео — как voiceVolume в рендере (0 — без звука). Музыка и эффекты идут мимо <video>
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.volume = Math.min(1, Math.max(0, s.voiceVolume / 100));
    v.muted = s.voiceVolume === 0;
  }, [s.voiceVolume, stage, videoUrl]);

  /* ——— Воспроизведение: цикл по клипу, пропуск вырезанного, эффекты ——— */
  const hookOn = s.hookOn && hookText.trim().length > 0;
  const hookEnd = job?.plan?.hookEnd ?? 3.2;
  // «Кино»: чёрно-белая цитата и крупные суммы этого клипа (или всего видео — «Экспорт видео» тоже их рисует) —
  // та же выборка, что в движке (src/lib/cinema.ts). Хук — первые 3.2 с готового клипа, поэтому время без пауз
  const cinema = s.look === "cinema";
  const cinemaQ = useMemo(
    () => (cinema ? cinemaQuote(job?.plan, range.start, range.end, clipCuts) : null),
    [cinema, job?.plan, range.start, range.end, clipCuts],
  );
  const cinemaCo = useMemo(
    () => (cinema ? cinemaCallouts(job?.plan, range.start, range.end, clipCuts, hookOn, (t) => mapTime(t, intervals)) : []),
    [cinema, job?.plan, range.start, range.end, clipCuts, hookOn, intervals],
  );
  // Подписи сумм — на языке субтитров (перевод: «1,5 МЛН ₽» → «1.5M ₽»), как в движке
  const capsRu = useMemo(() => captionPhrases.some((p) => p.words.some((w) => /[а-яё]/i.test(w.text))), [captionPhrases]);
  const cinemaNow = cinemaCo.find((c) => time >= c.at - CALLOUT_LEAD && time < c.at - CALLOUT_LEAD + CALLOUT_LEN);
  const outPlan = useMemo(() => {
    const toOut = <T extends { start: number; end: number }>(items: T[]) =>
      items
        .filter((it) => it.end > range.start && it.start < range.end)
        .map((it) => ({ ...it, start: mapTime(it.start, intervals), end: mapTime(it.end, intervals) }))
        .filter((it) => it.end - it.start > 0.05);
    return { shots: toOut(job?.plan?.shots ?? []), accents: toOut(job?.plan?.accents ?? []) };
  }, [job?.plan, intervals, range.start, range.end]);
  const zoom = s.zoom ? zoomAt(outNow, outPlan.shots, outPlan.accents) : 1;
  // Точка, вокруг которой превью увеличивает кадр (transform-origin): лицо встаёт туда же, что и в рилсе
  const focus = `${zoomOrigin(aim.fx, aim.gx, zoom) * 100}% ${zoomOrigin(aim.fy, aim.gy, zoom) * 100}%`;
  // «Экран пополам» — только если движок нашёл двоих участников и они стоят не вплотную (splitApart, как в движке)
  const speakers = job?.speakers;
  const canSplit = Boolean(speakers && speakers.length >= 2 && splitApart(speakers[0], speakers[1], job?.width ?? 1920));
  // Окна участников — как split_panels в движке: в 16:9 рядом (половина ширины), иначе друг над другом
  // Стрим с найденной вебкой: «вебка сверху, игра снизу» — только в вертикали 9:16 (как в движке)
  const streamCam = s.layout === "stream" && s.aspect === "9:16" ? (job?.facecam ?? null) : null;
  const split = useMemo<[Panel, Panel] | null>(() => {
    if (streamCam) return streamPanels(streamCam, job?.width ?? 1920, job?.height ?? 1080, canvas.w, canvas.h);
    if (s.layout !== "split" || !canSplit || !speakers) return null;
    const sw = job?.width ?? 1920;
    const sh = job?.height ?? 1080;
    const side = canvas.w > canvas.h;
    const aspect = side ? canvas.w / 2 / canvas.h : canvas.w / (canvas.h / 2);
    return [panelRect(speakers[0], sw, sh, aspect, speakers[1]), panelRect(speakers[1], sw, sh, aspect, speakers[0])];
  }, [s.layout, canSplit, speakers, canvas, job?.width, job?.height, streamCam]);
  // Стык окон (доля высоты): «пополам» — середина, «вебка + игра» — под вебкой
  const seam = streamCam ? streamTopPx(canvas.h) / canvas.h : 0.5;
  const layoutOut = streamCam ? "stream" : split ? "split" : "single";
  // «Кино»: вставки B-roll на словах по теме и стоп-кадр на цитате (время клипа) — как broll.py в движке.
  // Стоп-кадр — не в «пополам»
  const cinemaBr = useMemo(
    () =>
      cinema
        ? cinemaBrolls(captionPhrases, range.start, range.end, clipCuts, s.removeFillers, hookOn, cinemaQ, cinemaCo, (t) => mapTime(t, intervals), outTotal, capsRu)
        : [],
    [cinema, captionPhrases, range.start, range.end, clipCuts, s.removeFillers, hookOn, cinemaQ, cinemaCo, intervals, outTotal, capsRu],
  );
  const cinemaFz = useMemo(
    () => (cinema && !split ? cinemaFreeze(cinemaQ, (t) => mapTime(t, intervals)) : null),
    [cinema, split, cinemaQ, intervals],
  );
  const brollThemes = useMemo(() => [...new Set(cinemaBr.map((b) => b.theme))], [cinemaBr]);
  // Настоящие видео для вставок (Pexels или Pixabay через /api/stock): все темы сразу — ответы в кэше CDN, и «Скачать все»
  // получит ролики и для других клипов. Ключа на сервере нет — списки пустые, вставки рисованные
  const [stock, setStock] = useState<Record<string, StockClip[]>>({});
  const stockAsked = useRef(new Set<string>());
  const orient = s.aspect === "16:9" ? "landscape" : "portrait";
  useEffect(() => {
    if (!cinema) return;
    for (const th of STOCK_THEMES) {
      const key = `${orient}:${th}`;
      if (stockAsked.current.has(key)) continue;
      stockAsked.current.add(key);
      fetch(`/api/stock?theme=${th}&orient=${orient}`)
        .then((r) => (r.ok ? r.json() : { clips: [] }))
        .then((d: { clips?: StockClip[] }) => setStock((m) => ({ ...m, [key]: d.clips ?? [] })))
        .catch(() => setStock((m) => ({ ...m, [key]: [] })));
    }
  }, [cinema, orient]);
  /** Тема → ролик этого проекта (тот же уйдёт в рендер) */
  const stockFor = useMemo(() => {
    const out: Record<string, StockClip> = {};
    for (const th of STOCK_THEMES) {
      const pick = stockPick(stock[`${orient}:${th}`] ?? [], `${job?.id ?? ""}:${th}`);
      if (pick) out[th] = pick;
    }
    return out;
  }, [stock, orient, job?.id]);
  // «Кино», часть 3: титр-концовка с главной мыслью и вспышки на входе/выходе вставок и смене говорящего
  const cinemaEnd = useMemo(
    () =>
      cinema
        ? cinemaEndcard(cinemaQ, captionPhrases, range.start, range.end, clipCuts, s.removeFillers, hookOn ? hookText.trim() : null, outTotal)
        : null,
    [cinema, cinemaQ, captionPhrases, range.start, range.end, clipCuts, s.removeFillers, hookOn, hookText, outTotal],
  );
  // Звуки клипа: что и когда происходит в кадре готового рилса — тот же контекст, что собирает render.clip_sfx,
  // и тот же выбор (clipSfx3 = sfx_logic.clip_sfx), поэтому превью звучит как готовое видео
  const track = job?.track;
  const cinemaFlashes = useMemo(() => {
    if (!cinema) return [];
    const m = (t: number) => mapTime(t, intervals);
    const spk =
      follow && track?.mode === "speaker" && !split
        ? (track.shots ?? []).slice(1).filter(([t]) => range.start < t && t < range.end).map(([t]) => m(t))
        : [];
    return flashTimes(cinemaBr, spk, outTotal);
  }, [cinema, cinemaBr, follow, track, split, range.start, range.end, intervals, outTotal]);
  const planCues = job?.plan?.cues;
  const voiceDb = job?.voiceDb ?? null;
  const sfxEvents = useMemo<ClipSfx3[]>(() => {
    if (!sfxKit || s.sfx === "off" || outTotal <= 0) return [];
    const m = (t: number) => mapTime(t, intervals);
    const inside = (t: number) => intervals.some((r) => t >= r.start && t <= r.end);
    const words = clipPhrases
      .flatMap((p) => p.words)
      .filter((w) => w.end > range.start && w.start < range.end && inside(w.start))
      .map((w): [number, number] => [m(w.start), m(w.end)])
      .sort((x, y) => x[0] - y[0] || x[1] - y[1]);
    const zoomOn = s.zoom && !split;
    const ctx: SfxCtx = {
      total: outTotal,
      words,
      shots: zoomOn ? outPlan.shots : [],
      accents: zoomOn ? outPlan.accents : [],
      speakerCuts:
        follow && track?.mode === "speaker" && !split
          ? (track.shots ?? []).slice(1).filter(([t]) => range.start < t && t < range.end).map(([t]) => m(t))
          : [],
      emoji: [],
      cues: [],
      hook: hookOn,
      seed: Math.floor(range.start * 1000 + 0.5),
      voiceDb,
    };
    if (s.emoji) {
      for (const p of captionPhrases) {
        const ws = p.words.filter((w) => w.end > range.start && w.start < range.end && !(s.removeFillers && w.filler));
        if (!ws.length || !p.emoji) continue;
        const p0 = m(ws[0].start);
        const p1 = m(ws[ws.length - 1].end);
        if (p1 > 0 && p0 < outTotal && p1 - p0 >= 0.05) ctx.emoji.push({ t: p0, emo: p.emoji });
      }
    }
    for (const c of planCues ?? []) {
      if (!(range.start <= c.t && c.t < range.end && inside(c.t))) continue;
      const a0 = m(c.t);
      const a1 = m(c.end);
      ctx.cues.push({ a0, a1, kind: c.kind, first: c.first, ...cueGaps(words, a0, a1, outTotal) });
    }
    return clipSfx3(ctx, sfxKit, { style: s.sfx, meme: s.sfxMeme, volume: s.sfxVolume });
  }, [
    sfxKit, s.sfx, s.sfxMeme, s.sfxVolume, s.zoom, s.emoji, s.removeFillers, split, follow, track, planCues,
    voiceDb, outTotal, intervals, clipPhrases, captionPhrases, outPlan, hookOn, range.start, range.end,
  ]);
  // «Вжух» на стыке тизера и клипа — если эффекты включены (в готовом видео его ставит движок)
  const whoosh = useMemo(
    () => (sfxKit && teaser.length ? coldWhoosh(sfxKit, s.sfx, s.sfxVolume, voiceDb) : null),
    [sfxKit, teaser.length, s.sfx, s.sfxVolume, voiceDb],
  );
  useEffect(() => {
    loadSfx([...new Set(sfxEvents.map((e) => e.type)), ...(whoosh ? [whoosh.type] : [])]);
  }, [sfxEvents, whoosh, loadSfx]);

  // Скорость превью — как у готового клипа: видео и его копии (размытый фон, «экран пополам») играют быстрее,
  // голос не меняет высоту. Субтитры, зум, хук и эффекты считаются от currentTime — им ничего не нужно.
  // Копии появляются и пропадают со сменой кадра, поэтому проходим заново и при смене кадра, и при запуске
  const blurBg = frame.w < 0.999 || frame.h < 0.999;
  useEffect(() => {
    const box = previewBox.current;
    if (!box || !videoUrl) return;
    box.querySelectorAll("video").forEach((v) => {
      if (v.getAttribute("src") !== videoUrl) return; // только исходник, а не фон и не другие видео превью
      v.defaultPlaybackRate = speed;
      v.playbackRate = speed;
      v.preservesPitch = true;
    });
  }, [speed, videoUrl, stage, blurBg, split, playing]);

  // Тизер «Холодного начала» играет прямо сейчас: ref — для цикла кадров, state — для подписей времени
  const inTeaser = useRef(false);
  const [teaserNow, setTeaserNow] = useState(false);
  const setTeasing = useCallback((on: boolean) => {
    inTeaser.current = on;
    setTeaserNow(on);
  }, []);
  const [flash, setFlash] = useState(0); // номер вспышки после тизера: новый номер — новая вспышка

  /** Клип с самого начала — как в готовом видео: сначала тизер «Холодного начала» (если он есть), потом клип */
  const toTop = useCallback(
    (v: HTMLVideoElement) => {
      setTeasing(teaser.length > 0);
      v.currentTime = (teaser.length ? teaser[0].start : (intervals[0]?.start ?? 0)) + 0.02;
    },
    [teaser, intervals, setTeasing],
  );

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let prevB = mapTime(videoRef.current?.currentTime ?? 0, intervals);
    let queued = new Set<number>(); // события, уже поставленные в очередь на этом круге клипа
    let fresh = true; // первый кадр круга: звук, начавшийся «до нуля» (нарастание), можно начать с середины
    const loop = () => {
      const v = videoRef.current;
      // Пока браузер перематывает — ждём: иначе он ещё «стоит» до точки прыжка, и мы прыгали бы снова и снова
      if (v && intervals.length && !v.seeking) {
        let t = v.currentTime;
        const last = intervals[intervals.length - 1];
        // Перемотка встаёт на ближайший кадр — бывает чуть раньше точки. Пару кадров до начала куска считаем «внутри»,
        // а прыгаем чуть дальше начала: иначе превью застревало, снова и снова прыгая в одно и то же место
        const SNAP = 0.08;
        let joint = false; // на этом кадре тизер сменился клипом — «вжух» после сброса эффектов ниже
        if (inTeaser.current) {
          const tEnd = teaser.length ? teaser[teaser.length - 1].end : 0;
          if (!teaser.length || t < teaser[0].start - 0.5 || t > tEnd + 0.5) {
            setTeasing(false); // тизер выключили или ушли от него — дальше обычный клип
          } else if (t >= tEnd) {
            // Тизер доиграл: вспышка, «вжух» и клип с начала — так же склеено готовое видео
            setTeasing(false);
            setFlash((n) => n + 1);
            joint = true;
            v.currentTime = t = intervals[0].start + 0.02;
          } else if (!teaser.some((r) => t >= r.start - SNAP && t <= r.end)) {
            const next = teaser.find((r) => r.start - SNAP > t);
            if (next) v.currentTime = t = next.start + 0.02;
          }
        }
        if (!inTeaser.current) {
          if (t >= last.end) {
            toTop(v); // новый круг — как повтор готового видео: снова с тизера
            t = v.currentTime;
          } else if (t < intervals[0].start - 0.5) {
            v.currentTime = t = intervals[0].start + 0.02;
          } else if (!intervals.some((r) => t >= r.start - SNAP && t <= r.end)) {
            const next = intervals.find((r) => r.start - SNAP > t);
            if (next) v.currentTime = t = next.start + 0.02;
          }
        }
        // Эффекты — в шкале готового рилса. В очередь WebAudio ставим на 0.25 с вперёд: попадание точное
        // и не зависит от частоты кадров. Тизер — кусок того же клипа, поэтому и звуки в нём те же
        const b = mapTime(t, intervals);
        if (b < prevB - 0.05 || b - prevB > 0.5) {
          stopSfx(); // новый круг, тизер или перемотка
          queued = new Set();
          fresh = true;
        }
        const ctx = audioCtx.current;
        if (ctx?.state === "running") {
          if (joint && whoosh) playSfx(whoosh, ctx.currentTime, whoosh.offset);
          sfxEvents.forEach((e, i) => {
            if (queued.has(i) || e.t > b + 0.25) return;
            queued.add(i);
            const late = b - e.t;
            if (late > 0.08 && !(fresh && b < 0.3 && e.t <= 0.05)) return; // опоздали — пропускаем, а не играем невпопад
            // Время рилса идёт быстрее часов в speed раз: до звука ждём меньше. Сам звук — с обычной высотой
            playSfx(e, ctx.currentTime + Math.max(0, -late) / speed, Math.max(0, late) * e.rate);
          });
          fresh = false;
        }
        prevB = b;
        setTime(t);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      stopSfx();
    };
  }, [playing, intervals, sfxEvents, playSfx, stopSfx, teaser, whoosh, speed, toTop, setTeasing]);

  // Масштаб оверлеев превью под фактический размер кадра
  useEffect(() => {
    const el = previewBox.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setScale(e.contentRect.width / previewWidth(canvas)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [stage, canvas]);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      ensureAudio();
      // Запуск с начала клипа — как готовое видео: сначала тизер «Холодного начала»
      if (teaser.length && !inTeaser.current && v.currentTime <= (intervals[0]?.start ?? 0) + 0.25) toTop(v);
      // Пауза сразу после запуска (двойной клик, смена клипа) прерывает play() — это не ошибка
      v.play().catch(() => {});
    } else v.pause();
  }, [ensureAudio, teaser, intervals, toTop]);

  function seek(t: number) {
    const v = videoRef.current;
    if (!v) return;
    setTeasing(false); // перемотали — тизер не доигрываем, дальше обычный клип
    v.currentTime = Math.max(0, Math.min(t, duration || t));
    setTime(v.currentTime);
  }

  function selectClip(id: number | "all") {
    setSelected(id);
    setColdPick(false);
    const h = highlights.find((x) => x.id === id);
    seek(h ? clipRange(h).start : 0);
  }

  function seekFromPointer(clientX: number) {
    const el = timelineRef.current;
    if (!el || !duration) return;
    const r = el.getBoundingClientRect();
    const t = ((clientX - r.left) / r.width) * duration;
    if (clip && (t < range.start || t > range.end)) setSelected("all");
    seek(t);
  }

  /* ——— «Холодное начало»: включить, другой момент, своя фраза ——— */
  const setCold = (r: Range | null) =>
    setColds((c) => {
      const copy = { ...c };
      if (r) copy[cutKey] = { start: r.start, end: r.end };
      else delete copy[cutKey];
      return copy;
    });

  /** Включить — самый сильный момент клипа; false — подходящего нет */
  function coldToggle(on: boolean) {
    setColdPick(false);
    if (!on) {
      setTeasing(false);
      setCold(null);
      return true;
    }
    const best = coldSuggestions(clipPhrases, intervals, accents ?? [], s.removeFillers)[0];
    if (!best) return false;
    setCold(best);
    seek(best.start); // кадр тизера — сразу в превью
    return true;
  }

  /** «другой момент» — следующий по силе (после последнего — снова самый сильный) */
  function coldNext() {
    if (!coldSugs.length) return { nth: 0, count: 0 };
    const i = coldView ? coldView.nth - 1 : -1;
    const n = (i + 1) % coldSugs.length;
    setCold(coldSugs[n]);
    seek(coldSugs[n].start);
    return { nth: n + 1, count: coldSugs.length };
  }

  /** Тизер с фразы, которую выбрал человек (в списке или щелчком по таймлайну): выбранный момент или null — фраза не в клипе */
  function coldPhrase(p: { start: number; end: number }) {
    const pick = coldForPhrase(p, clipPhrases, intervals, accents ?? [], s.removeFillers);
    if (!pick) return null;
    setCold(pick);
    setColdPick(false);
    seek(pick.start);
    return pick;
  }

  /** Выбор фразы на таймлайне: фраза под щелчком или ближайшая — в полутора секундах или 12 px таймлайна */
  function coldPickAt(clientX: number) {
    const el = timelineRef.current;
    if (!el || !duration) return;
    const r = el.getBoundingClientRect();
    const t = ((clientX - r.left) / r.width) * duration;
    const gap = (p: ColdPhrase) => (t < p.start ? p.start - t : t > p.end ? t - p.end : 0);
    const near = coldPhrases.reduce<ColdPhrase | null>((a, p) => (!a || gap(p) < gap(a) ? p : a), null);
    if (near && gap(near) <= Math.max(1.5, (12 / r.width) * duration)) coldPhrase(near);
  }

  /**
   * Тизер тянут на таймлайне: целиком (t — новое начало, длина та же) или за край. Края липнут к словам,
   * тизер держит 1–4 с, не выходит за клип и обходит вырезанное (fitCold — так же его проверит движок)
   */
  function coldAdjust(kind: "move" | Edge, t: number, snap = 0, keep?: number) {
    const cur = coldRange;
    if (!cur) return;
    const stick = (edges: number[], x: number) => {
      if (snap <= 0) return x;
      const w = nearest(edges, x);
      return w != null && Math.abs(w - x) <= snap ? w : x;
    };
    // Тянут целиком — длина та, что была, когда взяли (у вырезанной паузы тизер подрезается, за ней — прежний)
    const len = Math.min(keep ?? cur.end - cur.start, range.end - range.start);
    let next: Range;
    if (kind === "move") {
      const a = Math.min(Math.max(stick(wordEdges.in, t), range.start), range.end - len);
      next = { start: a, end: a + len };
    } else if (kind === "in") {
      const a = Math.min(Math.max(stick(wordEdges.in, t), range.start, cur.end - COLD_MAX), cur.end - COLD_MIN);
      next = { start: a, end: cur.end };
    } else {
      const b = Math.max(Math.min(stick(wordEdges.out, t), range.end, cur.start + COLD_MAX), cur.start + COLD_MIN);
      next = { start: cur.start, end: b };
    }
    const fit = fitCold({ start: Math.round(next.start * 1000) / 1000, end: Math.round(next.end * 1000) / 1000 }, intervals);
    if (!fit) return;
    setCold(fit);
    seek(kind === "out" ? Math.max(fit.start, fit.end - 0.04) : fit.start);
  }

  /* ——— Монтаж: края клипа, вырезанные куски, отметки I/O ——— */
  // Края слов: к ним липнет край клипа, когда его тянут, — начало чуть до слова, конец чуть после
  const wordEdges = useMemo(() => {
    const ws = phrases.flatMap((p) => p.words);
    return {
      in: ws.map((w) => Math.max(0, w.start - 0.05)).sort((a, b) => a - b),
      out: ws.map((w) => w.end + 0.05).sort((a, b) => a - b),
    };
  }, [phrases]);

  /** Новый край выбранного клипа: внутри видео и клип не короче секунды. snap — допуск (с), в котором край липнет к слову */
  function trimClip(edge: Edge, t: number, snap = 0) {
    if (!clip) return null;
    const cur = clipRange(clip);
    if (snap > 0) {
      const w = nearest(wordEdges[edge], t);
      if (w != null && Math.abs(w - t) <= snap) t = w;
    }
    t = Math.round(t * 100) / 100;
    const total = duration || job?.duration || Infinity;
    const next =
      edge === "in"
        ? { start: Math.min(Math.max(0, t), cur.end - MIN_CLIP), end: cur.end }
        : { start: cur.start, end: Math.max(Math.min(total, t), cur.start + MIN_CLIP) };
    // Вернули края движка — клип снова «как нашёл Clipzy» (и снова совпадает с уже скачанным во Free)
    const same = Math.abs(next.start - clip.start) < 0.005 && Math.abs(next.end - clip.end) < 0.005;
    const id = clip.id;
    setTrims((tr) => {
      const copy = { ...tr };
      if (same) delete copy[id];
      else copy[id] = next;
      return copy;
    });
    return edge === "in" ? next.start : next.end;
  }

  /** Край сдвинули (тянут, стрелки, ±0,1 с) — превью показывает кадр на этом краю */
  function onTrim(edge: Edge, t: number, snap = 0) {
    const at = trimClip(edge, t, snap);
    if (at != null) seek(edge === "out" ? at - 0.04 : at);
  }

  function resetTrim() {
    if (!clip) return;
    const id = clip.id;
    setTrims((tr) => {
      const copy = { ...tr };
      delete copy[id];
      return copy;
    });
    seek(clip.start);
  }

  /* ——— Резка как в CapCut: разрезы делят клип на куски, кусок под курсором удаляют или возвращают ——— */
  const clipSplits = useMemo(
    () => (splits[cutKey] ?? []).filter((t) => t > range.start + 0.05 && t < range.end - 0.05).sort((a, b) => a - b),
    [splits, cutKey, range.start, range.end],
  );
  // Куски клипа: границы — края клипа, разрезы и края удалённого (ближе 0,05 с — одна граница). Каждый кусок
  // либо в клипе, либо удалён целиком: удалённое движок получает теми же вырезками (cuts), что и раньше
  const pieces = useMemo(() => {
    const edges: number[] = [];
    for (const t of [range.start, range.end, ...clipSplits, ...clipCuts.flatMap((c) => [c.start, c.end])].sort((a, b) => a - b)) {
      if (!edges.length || t - edges[edges.length - 1] >= 0.05) edges.push(t);
    }
    const out: Piece[] = [];
    for (let i = 0; i + 1 < edges.length; i++) {
      const mid = (edges[i] + edges[i + 1]) / 2;
      out.push({ start: edges[i], end: edges[i + 1], removed: clipCuts.some((c) => c.start < mid && mid < c.end) });
    }
    return out;
  }, [range.start, range.end, clipSplits, clipCuts]);
  // Курсор ровно на разрезе (ближе 0,025 с — меньше кадра): какой из двух кусков убрать — непонятно, кусок не выбран
  const onSplitAt = (t: number) => clipSplits.some((s) => Math.abs(t - s) < 0.025);
  /** Кусок под курсором t (в самом конце клипа — последний); null — курсор вне клипа или ровно на разрезе */
  const pieceAt = (t: number) =>
    onSplitAt(t)
      ? null
      : (pieces.find((p) => t >= p.start - 0.001 && t < p.end) ??
        (pieces.length && Math.abs(t - range.end) < 0.05 ? pieces[pieces.length - 1] : null));
  const curPiece = pieceAt(time);
  const atSplit = onSplitAt(time);
  const canUndoCut = cutUndo.some((u) => u.key === cutKey);

  // Что правили последним — резку или субтитры: Ctrl+Z отменяет именно это (у субтитров свой Ctrl+Z в PhraseList)
  const lastEdit = useRef<"cut" | "subs">("subs");
  useEffect(() => {
    lastEdit.current = "subs";
  }, [phrases, translated]);
  const cutUndoFirst = () => lastEdit.current === "cut" && canUndoCut;

  /** Перед правкой — снимок разрезов и удалённого в этом клипе: «Отменить» вернёт его */
  function rememberCuts() {
    lastEdit.current = "cut";
    setCutUndo((u) => [...u.slice(-99), { key: cutKey, cuts: ownCuts ?? [], splits: splits[cutKey] ?? [] }]);
  }

  /** «Разрезать» (S): разрез там, где курсор, — клип делится на куски; лишний потом удаляют */
  function splitHere(): SplitResult {
    const now = videoRef.current?.currentTime ?? time;
    if (now <= range.start + 0.1 || now >= range.end - 0.1) return { status: "edge" };
    if (pieces.some((p) => Math.abs(p.start - now) < 0.1 || Math.abs(p.end - now) < 0.1)) return { status: "near" };
    if (clipSplits.length >= MAX_SPLITS) return { status: "full" };
    const at = Math.round(now * 1000) / 1000;
    rememberCuts();
    setSplits((s) => ({ ...s, [cutKey]: [...(s[cutKey] ?? []), at] }));
    videoRef.current?.pause(); // дальше выбирают кусок — видео не убегает
    seek(at); // курсор ровно на разрезе: кусок не выбран, пока не щёлкнут по нужному
    return { status: "ok", at };
  }

  /**
   * «Удалить кусок» (X): кусок под курсором уходит из клипа — превью его пропускает, движок убирает (cuts).
   * На удалённом куске — «Вернуть кусок». Клип целиком не удаляется: сначала его режут
   */
  function togglePiece(): PieceResult {
    const now = videoRef.current?.currentTime ?? time;
    if (onSplitAt(now)) return { status: "split" };
    const p = pieceAt(now);
    if (!p) return { status: "none" };
    if (p.removed) {
      const after = subtractCuts(ownCuts ?? [], [p]);
      if (normCuts(after, range.start, range.end).length > MAX_CUTS) return { status: "full" };
      rememberCuts();
      setCuts((c) => ({ ...c, [cutKey]: after }));
      return { status: "restored", start: p.start, end: p.end };
    }
    if (pieces.length <= 1) return { status: "whole" };
    const next = normCuts([...(ownCuts ?? []), p], range.start, range.end);
    if (next.length > MAX_CUTS) return { status: "full" };
    if (range.end - range.start - cutLength(next) < MIN_CLIP) return { status: "short" };
    rememberCuts();
    setCuts((c) => ({ ...c, [cutKey]: [...(c[cutKey] ?? []), { start: p.start, end: p.end }] }));
    // Дальше — следующий оставленный кусок (чуть внутрь: на границе кусок не выбран); после него ничего — конец
    // ближайшего оставленного перед ним. Так X подряд удаляет следующий кусок, а не возвращает удалённый
    const nxt = pieces.find((q) => q !== p && !q.removed && q.start >= p.end - 0.001);
    const prv = [...pieces].reverse().find((q) => q !== p && !q.removed && q.end <= p.start + 0.001);
    seek(nxt ? Math.min(nxt.start + 0.035, nxt.end) : prv ? Math.max(prv.start, prv.end - 0.04) : range.start);
    return { status: "ok", start: p.start, end: p.end };
  }

  /** «Отменить»: последний разрез или удаление в этом клипе */
  function undoCut() {
    let i = cutUndo.length - 1;
    while (i >= 0 && cutUndo[i].key !== cutKey) i--;
    if (i < 0) return false;
    const u = cutUndo[i];
    setCuts((c) => ({ ...c, [cutKey]: u.cuts }));
    setSplits((s) => ({ ...s, [cutKey]: u.splits }));
    setCutUndo((list) => list.filter((_, k) => k !== i));
    return true;
  }

  useEffect(() => {
    if (stage !== "editor") return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName;
      if (e.code === "Space" && !["TEXTAREA", "INPUT", "BUTTON"].includes(tag)) {
        e.preventDefault();
        togglePlay();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [stage, togglePlay]);

  // Список субтитров перерисовывается только при смене активной фразы, а не на каждом кадре превью, —
  // ему нужны постоянные колбэки: перемотка через последнюю версию seek и время прямо из плеера
  const seekLatest = useRef(seek);
  useEffect(() => {
    seekLatest.current = seek;
  });
  const seekSubs = useCallback((t: number, pause?: boolean) => {
    if (pause) videoRef.current?.pause(); // свой субтитр вписывают на паузе — иначе он уедет из кадра
    seekLatest.current(t);
  }, []);
  const playerTime = useCallback(() => videoRef.current?.currentTime ?? 0, []);

  /* ——— Перевод субтитров ——— */
  const srcLang = job?.language ?? "ru";
  const langOptions = [
    { id: "orig", label: t.langOriginal(srcLang.toUpperCase()) },
    ...(srcLang !== "ru" ? [{ id: "ru", label: t.langRu }] : []),
    ...(srcLang !== "en" ? [{ id: "en", label: t.langEn }] : []),
  ];

  async function chooseLang(id: string) {
    if (id === "orig" || translated[id]) {
      setLang(id);
      return;
    }
    if (!job) return;
    const jid = job.id;
    setTranslating(true);
    setLangError("");
    try {
      const res = await translateJob(jid, id);
      if (savedFor.current !== jid) return; // пока переводили, открыли другой проект — перевод не его
      // Правки перевода — поверх того же перевода (из сохранённого проекта, а если его нет — из браузера)
      const list = subs.adopt(jid, id, res.phrases, hasSaved.current ? (savedSubs.current[id] ?? null) : undefined);
      for (const [k, v] of Object.entries(res.titles)) engineHooks.current.add(`${id}:${k}\n${v}`);
      setTranslated((t) => ({ ...t, [id]: list }));
      setHooks((h) => ({
        ...Object.fromEntries(Object.entries(res.titles).map(([k, v]) => [`${id}:${k}`, v])),
        ...h,
      }));
      setLang(id);
    } catch (e) {
      setLangError(e instanceof Error ? e.message : t.errTranslate);
    } finally {
      setTranslating(false);
    }
  }

  /* ——— Экспорт ——— */
  const [coverBusy, setCoverBusy] = useState(false);

  /** Обложка: кадр под курсором, хук (или первая фраза клипа) крупно — сразу скачивается JPG.
   *  override — пользователь сразу после входа: в замыкании этого рендера ещё гость */
  async function downloadCover(override?: EngineUser) {
    if (!job) return;
    const u = override ?? user;
    if (u?.anon) {
      setAuthAsk({ reason: t.authToCover, then: "cover" });
      return;
    }
    videoRef.current?.pause();
    setCoverBusy(true);
    try {
      const title = (hookOn && hookText.trim()) || (captionPhrases[0] ? segmentText(captionPhrases[0]) : "");
      const blob = await makeCover(job.id, {
        t: videoRef.current?.currentTime ?? range.start,
        title,
        accent: s.accent,
        cropX: s.cropX,
        faceX: s.autoCrop ? faceX : null,
        faceY,
        frameScale: s.frameScale,
        layout: layoutOut,
        aspect: s.aspect,
        badge: s.badge && isPaidPlan(u?.plan, u?.anon), // во Free движок и так ставит водяной знак
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${(fileName || "clipzy").replace(/\.[^.]+$/, "")}-cover.jpg`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (e) {
      window.alert(e instanceof Error ? e.message : t.coverError);
    } finally {
      setCoverBusy(false);
    }
  }

  /** Окно «лимит клипов во Free»: сколько клипов из видео ещё ждут Pro */
  const clipsPaywall = (limit: number) => ({
    title: t.paywallTitle(limit),
    text: t.paywallText(Math.max(highlights.length - exported.length, 0)),
  });

  /** Настройки рендера клипа [start, end] — одни для «Экспорта» и «Скачать все», чтобы клипы архива
   *  не отличались от скачанных по одному. Фразы — оригинал или перевод, как сейчас в редакторе.
   *  cutList — вырезанные куски клипа (из normCuts), cold — момент «Холодного начала» (из coldFor) или null */
  function renderOptions(
    start: number,
    end: number,
    hook: string,
    fx: number | null,
    fy: number | null,
    u: EngineUser | null,
    cutList: Range[],
    cold: Range | null,
  ): RenderOptions {
    const src = lang === "orig" ? phrases : (translated[lang] ?? phrases);
    return {
      start,
      end,
      phrases: src
        .filter((p) => p.end > start && p.start < end)
        .map((p) => ({ words: p.words, emoji: p.emoji ?? null })),
      style: s.style,
      size: s.size,
      captionY: s.captionY,
      accent: s.accent,
      textColor: s.textColor,
      cropX: s.cropX,
      faceX: s.autoCrop ? fx : null,
      faceY: fy,
      frameScale: s.frameScale,
      layout: layoutOut,
      aspect: s.aspect,
      hook: s.hookOn && hook.trim() ? hook.trim() : null,
      removePauses: s.removePauses,
      zoom: s.zoom,
      progressBar: s.progressBar,
      emoji: s.emoji,
      removeFillers: s.removeFillers,
      sfx: s.sfx,
      sfxMeme: s.sfxMeme,
      sfxVolume: s.sfxVolume,
      music: s.music,
      musicVolume: s.musicVolume,
      voiceVolume: s.voiceVolume,
      // Секунды с точностью до миллисекунды — как округляет keep_intervals в движке
      cuts: cutList.map((c): [number, number] => [Math.round(c.start * 1000) / 1000, Math.round(c.end * 1000) / 1000]),
      badge: s.badge && isPaidPlan(u?.plan, u?.anon), // во Free водяной знак и так стоит
      cleanAudio: s.cleanAudio,
      speed: Math.round(speed * 100) / 100,
      // Уже в миллисекундах и внутри оставленного (fitCold): движок проверит то же самое
      coldOpen: cold ? [cold.start, cold.end] : null,
      // Надписи, которые видны в этом клипе (время исходника), — не больше 20, как принимает движок
      overlays: overlays.filter((o) => o.end > start && o.start < end).slice(0, 20),
      look: s.look ?? null,
      brollStock:
        s.look === "cinema" ? Object.fromEntries(Object.entries(stockFor).map(([k, c]) => [k, { id: c.id, url: c.url }])) : undefined,
    };
  }

  /** Момент «Холодного начала» клипа r так, как его получит движок: свой — если он ещё в клипе, иначе самый сильный */
  function coldFor(stored: Range | undefined, r: Range, cutList: Range[]): Range | null {
    if (!stored) return null;
    const ph = phrases.filter((p) => p.end > r.start && p.start < r.end);
    const iv = clipIntervals(ph, r, s.removePauses, s.removeFillers, cutList, job?.sound);
    const fit = fitCold(stored, iv);
    if (fit) return fit;
    const best = coldSuggestions(ph, iv, accents ?? [], s.removeFillers)[0];
    return best ? { start: best.start, end: best.end } : null;
  }

  /** override — пользователь сразу после входа: в замыкании этого рендера ещё гость, и окно входа открылось бы снова */
  async function exportClip(override?: EngineUser) {
    if (!job) return;
    const u = override ?? user;
    if (u?.anon) {
      setAuthAsk({ reason: t.authToExport, then: "export" });
      return;
    }
    if (lockedNow && exportLimit != null) {
      setPaywall(clipsPaywall(exportLimit));
      return;
    }
    videoRef.current?.pause();
    setRender({ id: "", status: "queued", progress: 0 });
    const key = clipKey(range.start, range.end);
    try {
      const name = clip ? (hooks[`${lang}:${clip.id}`] || hooks[`orig:${clip.id}`] || clip.title).slice(0, 200) : null;
      const { id } = await startRender(job.id, {
        ...renderOptions(range.start, range.end, hookText, faceX, faceY, u ?? null, clipCuts, coldRange),
        name,
      });
      if (exportLimit != null && !exported.includes(key)) setJob((j) => (j ? { ...j, exported: [...(j.exported ?? []), key] } : j));
      let fails = 0;
      const poll = async () => {
        try {
          const r = await getRender(id);
          fails = 0;
          setRender(r);
          if (r.status === "done") {
            trackGoal("export");
            if (s.look === "cinema") trackGoal("cinema");
          }
          if (r.status === "queued" || r.status === "rendering") setTimeout(poll, 700);
        } catch (e) {
          if ((e instanceof EngineError && e.status === 404) || ++fails > 60) {
            setRender({ id, status: "error", progress: 0, error: t.errRenderLost });
            return;
          }
          setTimeout(poll, 2000);
        }
      };
      poll();
    } catch (e) {
      if (e instanceof EngineError && e.status === 403) {
        setRender(null);
        // Гостю — вход; вошедшему 403 — это лимит клипов во Free (план могли сменить, пока открыт проект)
        if (u?.anon) setAuthAsk({ reason: e.message, then: "export" });
        else setPaywall(exportLimit != null ? clipsPaywall(exportLimit) : { title: t.limitTitle, text: e.message });
        return;
      }
      setRender({ id: "", status: "error", progress: 0, error: e instanceof Error ? e.message : t.errGeneric });
    }
  }

  /** Ждём, пока движок соберёт рендер: прогресс — в onProgress, итог — done или error. alive() ложно — сборку
   *  бросили (ушли со страницы, новый проект): перестаём спрашивать движок */
  async function waitRender(id: string, onProgress: (p: number) => void, alive: () => boolean): Promise<RenderState> {
    let fails = 0;
    for (;;) {
      await new Promise((r) => setTimeout(r, fails ? 2000 : 1000));
      if (!alive()) return { id, status: "error", progress: 0, error: null };
      try {
        const r = await getRender(id);
        fails = 0;
        if (r.status === "done" || r.status === "error") return r;
        onProgress(r.progress);
      } catch (e) {
        // Рендер пропал (машина уснула посреди сборки) или движок долго не отвечает
        if ((e instanceof EngineError && e.status === 404) || ++fails > 60) {
          return { id, status: "error", progress: 0, error: t.errRenderLost };
        }
      }
    }
  }

  /**
   * «Скачать все» (Studio): клипы подборки собираются по одному — с настройками редактора на момент нажатия, как
   * при экспорте каждого, — и скачиваются одним ZIP. Готовые клипы лежат на диске движка и переживают его сон:
   * те же клипы с теми же настройками («Собрать оставшиеся», окно закрыли и открыли снова) не пересобираем.
   */
  async function exportAll(override?: EngineUser) {
    if (!job || !highlights.length) return;
    let u = override ?? user;
    if (u?.anon) {
      setAuthAsk({ reason: t.authToAll, then: "all" });
      return;
    }
    if (!canBundle(u)) {
      // Тариф могли сменить в другой вкладке (купили Studio) — сверяемся со свежей сессией, прежде чем продавать его снова
      const fresh = await engineSession(true).catch(() => null);
      if (fresh) {
        setUser(fresh.user);
        u = fresh.user;
      }
      // Пока проверяли, вышли из аккаунта (сессия кончилась) — сначала вход, а не покупка
      if (u?.anon) {
        setAuthAsk({ reason: t.authToAll, then: "all" });
        return;
      }
      if (!canBundle(u)) {
        setPaywall({ title: t.allPaywallTitle, text: t.allPaywallText, studio: true });
        return;
      }
    }
    videoRef.current?.pause();
    const jobId = job.id;
    const clips = highlights.map((h) => {
      const title = hooks[`${lang}:${h.id}`] || hooks[`orig:${h.id}`] || h.title;
      const fx = h.faceX ?? job.faceX ?? null;
      const fy = h.faceY ?? job.faceY ?? null;
      // Клип — с обрезкой, вырезками и «Холодным началом» из «Монтажа», как при экспорте по одному
      const r = clipRange(h);
      const cut = normCuts(cuts[String(h.id)], r.start, r.end);
      const cold = coldFor(colds[String(h.id)], r, cut);
      return {
        h,
        title,
        opts: { ...renderOptions(r.start, r.end, hooks[`${lang}:${h.id}`] ?? "", fx, fy, u ?? null, cut, cold), name: title.slice(0, 200) },
      };
    });
    const sig = JSON.stringify(clips.map((c) => c.opts));
    const prev = batch && batch.jobId === jobId && batch.sig === sig ? batch.items : [];
    const done = new Map(prev.filter((i) => i.status === "done" && i.rid).map((i) => [i.id, i]));
    let items: BatchItem[] = clips.map(
      ({ h, title }) => done.get(h.id) ?? { id: h.id, title, rid: null, status: "waiting", progress: 0 },
    );
    const run = ++batchRun.current;
    const mine = () => batchRun.current === run;
    const patch = (id: number, p: Partial<BatchItem>) => {
      items = items.map((i) => (i.id === id ? { ...i, ...p } : i));
      if (mine()) setBatch((b) => (b ? { ...b, items } : b));
    };
    batchStop.current = false;
    setBatch({ jobId, run, sig, items, running: true, stopped: false, open: true });
    for (const { h, opts } of clips) {
      if (batchStop.current || !mine()) break;
      if (done.has(h.id)) continue;
      patch(h.id, { status: "rendering", progress: 0, error: null });
      try {
        const { id } = await startRender(jobId, opts);
        if (!mine()) return;
        patch(h.id, { rid: id });
        const r = await waitRender(id, (p) => patch(h.id, { progress: p }), mine);
        if (!mine()) return;
        if (r.status === "done") {
          patch(h.id, { status: "done", progress: 1 });
          trackGoal("export");
          if (opts.look === "cinema") trackGoal("cinema");
        } else {
          patch(h.id, { status: "error", progress: 0, error: r.error || t.errGeneric });
        }
      } catch (e) {
        if (!mine()) return;
        patch(h.id, { status: "error", progress: 0, error: e instanceof Error ? e.message : t.errGeneric });
        // Движок недоступен или отказал (тариф, сессия, лимит) — с остальными клипами будет то же: останавливаемся,
        // они подождут «Собрать оставшиеся». Сбой самой сборки клипа (5xx) — пробуем следующий
        if (!(e instanceof EngineError) || e.status < 500) batchStop.current = true;
      }
    }
    if (mine()) setBatch((b) => (b ? { ...b, items, running: false, stopped: batchStop.current } : b));
  }

  // «Сразу собрать все клипы» у стрима: проект открыт, его настройки и клипы — уже в этом рендере
  useEffect(() => {
    if (!autoRun || stage !== "editor" || job?.id !== autoRun || !highlights.length) return;
    const id = setTimeout(() => {
      setAutoRun(null);
      exportAll();
    }, 0);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- exportAll свежий из этого рендера; запуск — по autoRun
  }, [autoRun, stage, job?.id, highlights.length]);

  /** Архив ответил «часть клипов не найдена» (проект удалили, машина потеряла файлы): какие пропали — снова в
   *  очередь, их дособерёт «Собрать оставшиеся» */
  async function recheckBatch() {
    const b = batch;
    if (!b) return;
    const gone = new Set<number>();
    await Promise.all(
      b.items
        .filter((i) => i.status === "done" && i.rid)
        .map(async (i) => {
          try {
            if ((await getRender(i.rid as string)).status !== "done") gone.add(i.id);
          } catch (e) {
            if (e instanceof EngineError && e.status === 404) gone.add(i.id);
          }
        }),
    );
    if (!gone.size) return;
    setBatch((cur) =>
      cur && cur.sig === b.sig
        ? {
            ...cur,
            items: cur.items.map((i) => (gone.has(i.id) ? { ...i, status: "waiting", rid: null, progress: 0 } : i)),
          }
        : cur,
    );
  }

  async function afterAuth() {
    const next = authAsk?.then;
    setAuthAsk(null);
    const sess = await engineSession(true);
    setUser(sess.user);
    listJobs().then(setRecent).catch(() => {});
    loadUsage();
    // Свежий пользователь — прямо в вызов: user в этом замыкании ещё гостевой
    if (next === "export") exportClip(sess.user);
    if (next === "cover") downloadCover(sess.user);
    if (next === "all") exportAll(sess.user);
  }

  function reset() {
    flushSave();
    setFound(false);
    savedFor.current = null;
    openSeq.current++; // проект, который ещё открывался, уже не откроется поверх
    setOpening(false);
    setConflict(null);
    setSaveStatus("idle");
    if (window.location.search) window.history.replaceState(null, "", "/app");
    videoRef.current?.pause();
    setStage("upload");
    setVideoUrl(null);
    setJob(null);
    setPhrases([]);
    setHighlights([]);
    setTime(0);
    setDuration(0);
    setPlaying(false);
    setRender(null);
    batchRun.current++; // новый проект — «Скачать все» прошлого дальше не собираем
    setBatch(null);
    setPeaks(FALLBACK_PEAKS);
    setFromLink(false);
    setLink("");
    checkEngine();
  }

  /* ——— Проект сохраняется: снимок правок → браузер (сразу) → сервер (через пару секунд тишины) ——— */

  /** Всё, что человек поправил в проекте. Хуки — только свои: заголовки движка он может пересчитать */
  function buildSnapshot(): SavedProject {
    return {
      v: 1,
      settings: s,
      trims,
      cuts,
      splits,
      colds,
      hooks: Object.fromEntries(Object.entries(hooks).filter(([k, v]) => !engineHooks.current.has(`${k}\n${v}`))),
      overlays,
      lang,
      selected,
      subs: subs.pack(savedSubs.current),
    };
  }

  /** Отправить всё, что ещё не дошло до сервера (по всем проектам: ушли из проекта — его правки тоже дошлём) */
  function pushAll(keepalive = false) {
    for (const id of Object.keys(pending.current)) void pushSave(id, keepalive);
  }

  /**
   * Отправить правки проекта поверх известной версии сервера. Один запрос на проект за раз: второй с той же версией
   * получил бы ложный конфликт. Статус в шапке — только про открытый сейчас проект
   */
  async function pushSave(id: string, keepalive = false) {
    const state = pending.current[id];
    if (state == null || inflight.current.has(id) || blocked.current.has(id)) return;
    inflight.current.add(id);
    const base = serverRev.current[id] ?? 0;
    let r;
    try {
      r = await writeServer(id, base, state, keepalive);
    } finally {
      inflight.current.delete(id);
    }
    const current = savedFor.current === id;
    if (r.kind === "ok") {
      serverRev.current[id] = r.rev;
      if (pending.current[id] === state) {
        delete pending.current[id];
        markLocalSaved(id, r.rev, state);
        if (current) setSaveStatus("saved");
      } else {
        // Пока шёл запрос, появились новые правки — отправим их поверх только что записанной версии
        writeLocal(id, r.rev, true, pending.current[id]);
        void pushSave(id);
      }
      return;
    }
    if (r.kind === "conflict") {
      if (r.state == null && base !== 0) {
        // Правки на сервере удалили (уборка, другое устройство) — записываем заново
        serverRev.current[id] = 0;
        void pushSave(id);
        return;
      }
      // На сервере другая версия — не перетираем молча: спросим человека (а пока не пишем)
      blocked.current.add(id);
      if (current) setConflict({ id, rev: r.rev, state: r.state });
      return;
    }
    if (current) setSaveStatus("error");
    // Сеть вернётся — дошлём; «слишком большой проект» или вышли из аккаунта — повтор не поможет, правки — в браузере
    if (!r.fatal) {
      clearTimeout(serverTimer.current);
      serverTimer.current = setTimeout(() => pushAll(), 8000);
    }
  }

  /** Снимок изменился — в браузер сейчас, на сервер через 1,5 с. Снимок сразу после открытия — точка отсчёта */
  function storeSnapshot(id: string) {
    const state = JSON.stringify(buildSnapshot());
    if (baseline.current) {
      baseline.current = false;
      lastSaved.current = state;
      return;
    }
    if (state === lastSaved.current) return;
    lastSaved.current = state;
    pending.current[id] = state;
    writeLocal(id, serverRev.current[id] ?? 0, true, state);
    if (blocked.current.has(id)) return; // конфликт: правки копятся в браузере, пока человек не решит
    setSaveStatus("saving");
    clearTimeout(serverTimer.current);
    serverTimer.current = setTimeout(() => pushAll(), 1500);
  }

  /** Уходим из проекта (другой проект, «Новое видео», закрыли вкладку) — дописываем правки сразу */
  function flushSave(keepalive = false) {
    clearTimeout(localTimer.current);
    if (job && savedFor.current === job.id) storeSnapshot(job.id);
    pushAll(keepalive);
  }

  /** Конфликт: открыть версию с сервера — свои недошедшие правки отбрасываем */
  function takeTheirs() {
    const c = conflict;
    if (!c || !job || job.id !== c.id) return;
    delete pending.current[c.id];
    blocked.current.delete(c.id);
    const theirs = cleanProject(c.state);
    if (theirs) markLocalSaved(c.id, c.rev, JSON.stringify(c.state));
    openReady(job, theirs, c.rev);
  }

  /** Конфликт: оставить свои правки — записываем их поверх версии с сервера */
  function keepMine() {
    const c = conflict;
    if (!c) return;
    serverRev.current[c.id] = c.rev;
    blocked.current.delete(c.id);
    setConflict(null);
    setSaveStatus("saving");
    void pushSave(c.id);
  }

  // Правка — снимок через 0,3 с тишины (тянут край или тизер — не на каждый кадр)
  const commitSave = useEffectEvent((id: string) => {
    if (savedFor.current === id && job?.id === id) storeSnapshot(id);
  });
  useEffect(() => {
    const id = job?.id;
    if (stage !== "editor" || !id || savedFor.current !== id) return;
    clearTimeout(localTimer.current);
    localTimer.current = setTimeout(() => commitSave(id), 300);
  }, [stage, job?.id, s, trims, cuts, splits, colds, hooks, overlays, lang, selected, phrases, translated]);

  // Закрыли вкладку или ушли с неё — правки сразу в браузер и на сервер
  const flushOnHide = useEffectEvent(() => flushSave(true));
  useEffect(() => {
    const onHide = () => flushOnHide();
    const onVisibility = () => document.visibilityState === "hidden" && flushOnHide();
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  // Язык субтитров из сохранения — когда редактор встал (переводу нужен открытый проект). Подставили —
  // это всё ещё «как открыли», а не правка: следующий снимок — снова точка отсчёта
  const restoreLang = useEffectEvent(async (l: string) => {
    await chooseLang(l);
    baseline.current = true;
  });
  useEffect(() => {
    const l = pendingLang.current;
    if (stage !== "editor" || !job || !l) return;
    pendingLang.current = null;
    void restoreLang(l);
  }, [stage, job]);

  // Ссылка на проект (/app?job=…): обновили страницу, открыли с закладки или с другого устройства — сразу в него
  const openFromUrl = useEffectEvent((id: string) => void openRecent({ id }));
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("job");
    if (!id || !/^[0-9a-f]{12}$/.test(id)) return;
    const timer = setTimeout(() => openFromUrl(id)); // отменится, если React перезапустит эффект (строгий режим)
    return () => clearTimeout(timer);
  }, []);

  // «Назад» и «Вперёд» браузера: к списку проектов или в проект из истории
  const onHistory = useEffectEvent(() => {
    const id = new URLSearchParams(window.location.search).get("job");
    if (id && /^[0-9a-f]{12}$/.test(id)) {
      if (id !== job?.id) void openRecent({ id });
    } else if (stage === "editor") reset();
  });
  useEffect(() => {
    const h = () => onHistory();
    window.addEventListener("popstate", h);
    return () => window.removeEventListener("popstate", h);
  }, []);

  /* ——— Экран загрузки ——— */
  if (stage === "upload") {
    // Длина видео по тарифу. Пока движок спит, его не спросить — те же лимиты, что в движке: Free 20 минут, платные 30
    const maxMinutes = usage?.maxVideoMinutes || (isPaidPlan(user?.plan, user?.anon) ? 30 : 20);
    // Pro и Studio: сколько минут видео осталось в этом месяце (у Free и гостя месячного лимита нет)
    const capMinutes = usage?.month.capMinutes ?? null;
    const minutesLeft =
      usage && capMinutes != null
        ? t.minutesLeft(
            Math.max(0, Math.floor(capMinutes - usage.month.usedMinutes)),
            capMinutes,
            resetDay(usage.month.resetsAt, t.dateLocale),
          )
        : null;
    // Справа — картотека проектов, если они есть; без них заявка стоит одна по центру
    const hasProjects = Boolean(engineOk) && recent.length > 0;
    return (
      <div className="paper flex min-h-dvh flex-col">
        <TopBar user={user} />
        {/* Открываем проект по ссылке или из списка: проект с движка и правки — экран загрузки не мелькает пустым */}
        {opening && (
          <div role="status" className="fixed inset-0 z-40 flex items-center justify-center gap-2.5 bg-ink/90 text-dim">
            <LoaderCircle className="h-5 w-5 animate-spin" aria-hidden="true" />
            {t.openingProject}
          </div>
        )}
        {authAsk && <AuthModal reason={authAsk.reason} onClose={() => setAuthAsk(null)} onSuccess={afterAuth} />}
        {paywall && <Paywall {...paywall} studio={paywall.studio ?? user?.plan === "pro"} onClose={() => setPaywall(null)} />}
        <main
          className={`mx-auto grid w-full flex-1 content-start items-start gap-x-14 gap-y-12 px-5 pb-12 pt-8 sm:pt-12 [@media(max-height:760px)]:pt-6 ${
            hasProjects ? "max-w-5xl lg:grid-cols-[minmax(0,1fr)_340px]" : "max-w-xl"
          }`}
        >
          <section aria-labelledby="new-project" className="min-w-0">
            <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
              <h1 id="new-project" className="text-[34px] font-extrabold leading-[1.05] tracking-[-0.035em] sm:text-[44px]">
                <Marked text={t.newProject} mark={t.newProjectMark} />
              </h1>
              <EngineBadge ok={engineOk} wake={wake} />
            </div>
            <p className="mt-2 text-dim">{t.newProjectHint}</p>

            {(wake?.state === "installing" || wake?.state === "starting") && <WakePanel wake={wake} />}

            {/* Заявка на монтаж — та же карточка-пропуск, что на входе и в профиле: видео кладут в неё */}
            <div className={`pg-pass up-pass mt-8 ${dragOver ? "is-over" : ""}`}>
              <span className="pg-pass-paper" aria-hidden="true" />
              <span className="pg-pass-slot" aria-hidden="true" />
              <div className="pg-pass-head" aria-hidden="true">
                <span className="flex min-w-0 items-center gap-2.5">
                  <LogoIcon className="h-6 w-6 shrink-0" />
                  <span className="truncate">{t.requestHead}</span>
                </span>
                <span className="whitespace-nowrap font-medium text-[#5c5549]">№ 9:16</span>
              </div>

              <div className="up-body">
                {engineOk !== false && (
                  <div className="mb-5">
                    <div
                      role="radiogroup"
                      aria-label={t.modeLabel}
                      className="grid grid-cols-2 rounded-[10px] border border-line-strong p-1 text-[14px] font-semibold"
                    >
                      <button
                        type="button"
                        role="radio"
                        aria-checked={!streamMode}
                        onClick={() => setStreamMode(false)}
                        className={`h-9 cursor-pointer rounded-[7px] transition-colors ${!streamMode ? "bg-fg text-ink" : "text-dim hover:text-fg"}`}
                      >
                        {t.modeVideo}
                      </button>
                      <button
                        type="button"
                        role="radio"
                        aria-checked={streamMode}
                        onClick={pickStream}
                        className={`flex h-9 cursor-pointer items-center justify-center gap-2 rounded-[7px] transition-colors ${
                          streamMode ? "bg-fg text-ink" : "text-dim hover:text-fg"
                        }`}
                      >
                        {t.modeStream}
                        <span className="rounded-[4px] bg-[#ffd60a] px-1.5 py-px font-mono text-[10px] font-bold uppercase tracking-wider text-[#17140f]">
                          Studio
                        </span>
                      </button>
                    </div>
                    {streamMode && (
                      <div className="mt-3 text-sm leading-relaxed text-dim">
                        <p>{t.streamHint}</p>
                        <p className="mt-1 font-mono text-xs text-faint">{t.streamMinutes}</p>
                        <label className="mt-3 flex cursor-pointer items-start gap-2.5 text-fg">
                          <input
                            type="checkbox"
                            checked={streamAuto}
                            onChange={(e) => setStreamAuto(e.target.checked)}
                            className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-[#17140f]"
                          />
                          {t.streamAuto}
                        </label>
                      </div>
                    )}
                  </div>
                )}
                {engineOk === false && SANDBOX && (wake?.state === "quota" || wake?.state === "failed") ? (
                  <div className="up-alert">
                    <TriangleAlert className="mt-0.5 h-5 w-5 shrink-0 text-rec" aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="font-semibold">{wake.state === "quota" ? t.quotaTitle : t.setupFailedTitle}</p>
                      <p className="mt-1 text-sm leading-relaxed text-dim">
                        {wake.state === "quota" ? t.quotaText : t.setupFailedText}
                      </p>
                      {wake.state === "failed" && (
                        <button onClick={retrySetup} className="up-ghost mt-4">
                          <RotateCw className="h-4 w-4" aria-hidden="true" /> {t.retrySetup}
                        </button>
                      )}
                    </div>
                  </div>
                ) : engineOk === false ? (
                  <div className="up-alert">
                    <TriangleAlert className="mt-0.5 h-5 w-5 shrink-0 text-rec" aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="font-semibold">{isLocalSite() ? t.engineOffTitle : t.engineOffPublicTitle}</p>
                      {isLocalSite() ? (
                        <p className="mt-1 text-sm leading-relaxed text-dim">
                          {t.engineOffOpen} <span className="font-mono text-fg">clipzy-engine</span> {t.engineOffRun}{" "}
                          <span className="font-mono text-fg">start-engine.bat</span>
                          {t.engineOffTail}
                        </p>
                      ) : (
                        // Посетителям публичного сайта инструкция про start-engine.bat ни к чему
                        <p className="mt-1 text-sm leading-relaxed text-dim">{t.engineOffPublicText}</p>
                      )}
                      <button onClick={checkEngine} className="up-ghost mt-4">
                        <RotateCw className="h-4 w-4" aria-hidden="true" /> {t.checkAgain}
                      </button>
                    </div>
                  </div>
                ) : (
                  // Зона вклейки: файл можно бросить на неё или нажать — откроется выбор файла. Кнопка внутри — для
                  // клавиатуры; щелчок мимо неё (по буквам, по пустому месту) тоже открывает выбор
                  <div
                    className={`up-drop ${dragOver ? "is-over" : ""}`}
                    aria-disabled={!engineOk || undefined}
                    onClick={(e) => {
                      if (engineOk && !(e.target as Element).closest("button")) inputRef.current?.click();
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragOver(true);
                    }}
                    // Ушли с зоны, а не на её букву или подпись
                    onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setDragOver(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragOver(false);
                      if (engineOk) acceptFile(e.dataTransfer.files[0]);
                    }}
                  >
                    {/* «clipzy» из вырезанных букв: падают при открытии, привстают, когда несут файл */}
                    <BigWordmark intro="mount" lift={dragOver} className="bw-upload" />
                    <p className="mt-4 text-center text-[17px] font-semibold leading-snug">{t.dropVideo}</p>
                    <p className="mt-1 text-center font-mono text-xs text-faint">
                      {streamMode ? t.streamDropFormats : SANDBOX ? t.dropFormatsMax(maxMinutes) : t.dropFormats}
                    </p>
                    {minutesLeft && <p className="mt-1 text-center font-mono text-xs text-dim">{minutesLeft}</p>}
                    <button type="button" disabled={!engineOk} onClick={() => inputRef.current?.click()} className="up-pick mt-5">
                      <Upload className="h-4 w-4" aria-hidden="true" /> {t.chooseFile}
                    </button>
                  </div>
                )}

                {engineOk && (
                  <form onSubmit={acceptLink} className="mt-6">
                    <div className="up-or">{t.orPasteLink}</div>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <label htmlFor="video-link" className="sr-only">
                        {t.linkLabel}
                      </label>
                      <div className="up-field">
                        <Link2 className="h-4 w-4 shrink-0 text-faint" aria-hidden="true" />
                        <input
                          id="video-link"
                          type="url"
                          inputMode="url"
                          value={link}
                          onChange={(e) => setLink(e.target.value)}
                          placeholder={streamMode ? t.streamLinkPlaceholder : t.linkPlaceholder}
                          className="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-faint sm:text-[15px]"
                        />
                      </div>
                      <button disabled={!link.trim()} className="up-go">
                        {t.linkSubmit}
                      </button>
                    </div>
                    <label className="mt-3 flex cursor-pointer items-start gap-2.5 text-sm text-dim">
                      <input
                        type="checkbox"
                        checked={linkRights}
                        onChange={(e) => setLinkRights(e.target.checked)}
                        className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-[#17140f]"
                      />
                      {t.linkRights}
                    </label>
                  </form>
                )}
              </div>

              <div className="pg-pass-stub" aria-hidden="true">
                {t.requestStub}
                <small>{t.requestStubSmall}</small>
                <svg viewBox="0 0 16 18" className="pg-pass-punch" fill="none">
                  <path d="M2.2 1.6 L14.6 9 L2.2 16.4 Z" fill="rgba(60,40,10,0.16)" />
                  <path d="M2.4 2.6 L13.4 9" stroke="rgba(60,40,10,0.35)" strokeWidth={1.2} strokeLinecap="round" />
                </svg>
              </div>
            </div>

            <p className="mt-5 text-xs leading-relaxed text-faint">
              {t.uploadConsent[0]}
              <a href="/privacy" target="_blank" className="underline hover:text-fg">
                {t.uploadConsent[1]}
              </a>
              {t.uploadConsent[2]}
            </p>
            <input
              ref={inputRef}
              type="file"
              accept="video/*"
              hidden
              onChange={(e) => acceptFile(e.target.files?.[0])}
            />
            <p ref={uploadStatus} role="status" className="mt-4 flex min-h-5 items-start gap-2 text-sm text-rec">
              {error && <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />}
              {error}
            </p>
            {retryable && error && (
              <button onClick={() => retryStream(retryable)} className="up-ghost mt-2">
                <RotateCw className="h-4 w-4" aria-hidden="true" /> {t.streamRetry}
              </button>
            )}

            {SANDBOX && engineOk && wake?.state === "asleep" && recent.length === 0 && (
              <button onClick={wakeForRecent} className="up-ghost mt-6">
                <Clock className="h-4 w-4" aria-hidden="true" /> {t.showRecent}
              </button>
            )}
          </section>

          {/* Мои проекты — картотека: карточка на проект, сверху дата, имя, длина и сколько клипов нашлось */}
          {hasProjects && (
            <section aria-labelledby="my-projects" className="min-w-0 lg:pt-2">
              <h2 id="my-projects" className="text-[24px] font-extrabold tracking-[-0.025em]">
                {t.myProjects}
              </h2>
              <ul className="up-cards mt-5">
                {recent.map((r, i) => (
                  <li key={r.id} className="up-card" style={{ rotate: `${[-0.7, 0.5, -0.3, 0.8, -0.5, 0.3][i % 6]}deg` }}>
                    <button onClick={() => openRecent(r)} className="up-card-open">
                      <span className="up-card-head">
                        {t.projectHead(
                          new Date(r.created * 1000).toLocaleDateString(t.dateLocale, { day: "numeric", month: "short" }),
                        )}
                      </span>
                      <span className="up-card-name" title={r.name}>{projectTitle(r.name)}</span>
                      <span className="up-card-meta">
                        <span>{formatTime(r.duration)}</span>
                        {r.mode === "stream" && (
                          <span className="rounded-[4px] bg-fg px-1.5 py-px font-mono text-[10px] font-bold uppercase tracking-wider text-ink">
                            {t.streamBadge}
                          </span>
                        )}
                        <span className="up-card-clips">{t.clipsCount(r.clips)}</span>
                      </span>
                      <Note className="up-card-go">{t.openProject}</Note>
                    </button>
                    <button
                      onClick={() => removeRecent(r)}
                      aria-label={t.deleteProjectAria(r.name)}
                      title={t.deleteProject}
                      className="up-card-del"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </main>
        <LegalLinks className="px-5 pb-6" />
      </div>
    );
  }

  /* ——— Загрузка и обработка ——— */
  if (stage === "uploading" || stage === "processing") {
    // Файл: «Загрузка файла» → …; ссылка: «Скачивание по ссылке» → …
    const stages = STAGES.filter((key) => key !== (fromLink ? "upload" : "download"));
    // Стрим ждёт облачное распознавание (queue) — это всё ещё расшифровка
    const jobStage = job?.stage === "queue" ? "transcribe" : job?.stage;
    const found = stages.findIndex((key) => key === jobStage);
    const isStream = job?.mode === "stream" || streamMode;
    const first = stage === "uploading" || (fromLink && (!job || job.stage === "download"));
    const current = first ? 0 : Math.max(found, 1);
    const firstP = fromLink ? (job?.stage === "download" ? (job?.progress ?? 0) : 0) : uploadP;
    const overall = first ? firstP * 0.1 : 0.1 + (job?.progress ?? 0) * 0.9;
    return (
      <div className="paper flex min-h-dvh flex-col">
        <TopBar user={user} />
        <main className="flex flex-1 items-center justify-center px-5 py-10">
          <div className="w-full max-w-sm">
            {/* Заставка — фото на столе под скотчем; ниже монтажный лист: этапы отмечаются красной ручкой */}
            <figure className="photo relative -rotate-[1.2deg] rounded-[18px]">
              <span className="tape -top-3 left-1/2 -translate-x-1/2 rotate-2" aria-hidden="true" />
              <LogoSting variant="wide" className="aspect-video w-full rounded-[11px]" />
            </figure>
            <div className="up-sheet mt-9">
              <div className="up-sheet-head">
                <span>{t.sheetHead}</span>
                <span className="tabular-nums text-[#5c5549]">{t.processing(Math.round(overall * 100))}</span>
              </div>
              <h2 className="mt-3 truncate text-xl font-bold tracking-[-0.02em]">{projectTitle(fileName)}</h2>
              {first && firstP === 0 && (wake?.state === "installing" || wake?.state === "starting") && <WakePanel wake={wake} />}
              <ol className="mt-5 space-y-3">
                {stages.map((key, i) => {
                  const done = i < current;
                  const now = i === current;
                  const pct =
                    now && (key === "upload" || key === "download")
                      ? firstP
                      : now && key === "transcribe"
                        ? Math.max(0, ((job?.progress ?? 0) - 0.08) / 0.8)
                        : null;
                  return (
                    <li key={key} className="flex items-center gap-3 text-[15px]">
                      <span className={`up-box ${done ? "is-done" : now ? "is-now" : ""}`}>
                        {done ? (
                          <HandCheck draw className="h-6 w-6 text-rec" />
                        ) : now ? (
                          <LoaderCircle className="h-3.5 w-3.5 animate-spin text-pen" aria-hidden="true" />
                        ) : null}
                      </span>
                      <span className={done ? "text-dim line-through decoration-[rgba(184,54,26,0.55)]" : now ? "font-semibold text-fg" : "text-faint"}>
                        {isStream && (key === "highlights" || key === "face") ? t.streamStages[key] : t.stages[key]}
                      </span>
                      {pct !== null && (
                        <span className="ml-auto font-mono text-xs tabular-nums text-dim">{Math.round(pct * 100)}%</span>
                      )}
                    </li>
                  );
                })}
              </ol>
              {/* Сколько сделано — полоса жёлтым маркером */}
              <div className="up-progress mt-6" aria-hidden="true">
                <span style={{ width: `${overall * 100}%` }} />
              </div>
            </div>
            {isStream ? (
              <p className="postit relative mt-8 flex rotate-[1deg] gap-2 px-5 pb-4 pt-5 text-sm leading-relaxed">
                <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                {job?.stage === "queue" ? t.streamQueue : t.streamWait}
              </p>
            ) : slowHint && (
              <p className="postit relative mt-8 flex rotate-[1deg] gap-2 px-5 pb-4 pt-5 text-sm leading-relaxed">
                <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                {SANDBOX ? t.slowHintCpu : t.slowHint}
              </p>
            )}
          </div>
        </main>
      </div>
    );
  }

  /* ——— Редактор ——— */
  const playhead = duration ? time / duration : 0;
  // Время готового рилса: тизер «Холодного начала», затем клип — и всё со скоростью. На паузе в самом начале
  // клипа — ноль: Play начнёт с тизера (то же условие, что в togglePlay)
  const atTop = teaser.length > 0 && !playing && time <= (intervals[0]?.start ?? 0) + 0.25;
  const reelNow = (teaserNow ? mapTime(time, teaser) : atTop ? 0 : teaserLen + outNow) / speed;
  const reelTotal = (teaserLen + outTotal) / speed;
  // Вставка, что сейчас на экране; в тизере — только целиком в его куске (как в движке)
  const brollHit = cinemaBr.find((b) => outNow >= b.at && outNow < b.at + BROLL_LEN);
  const teaserFrom = teaser.length ? mapTime(teaser[0].start, intervals) : 0;
  const brollNow =
    brollHit && (!teaserNow || (brollHit.at >= teaserFrom && brollHit.at + BROLL_LEN <= teaserFrom + teaserLen))
      ? { theme: brollHit.theme, t: outNow - brollHit.at }
      : null;
  // «Пополам» — только пока двое в кадре вместе (на крупных планах — обычный кадр), как в движке; у старых
  // проектов окон нет — весь клип
  const splitNow = split && (!job?.together || job.together.some(([a, b]) => time >= a && time < b)) ? split : null;
  const freezeNow = cinemaFz && outNow >= cinemaFz[0] && outNow < cinemaFz[1] ? { t: outNow - cinemaFz[0], len: cinemaFz[1] - cinemaFz[0] } : null;
  // Титр-концовка — последние ENDCARD_LEN с клипа (в тизере его нет: тизер не доходит до конца клипа)
  const endcardNow =
    cinemaEnd && !teaserNow && outNow >= outTotal - ENDCARD_LEN ? { text: cinemaEnd, t: outNow - (outTotal - ENDCARD_LEN) } : null;
  const flashNow = teaserNow ? 0 : cinemaFlashes.reduce((a, ft) => Math.max(a, flashAlpha(outNow - ft)), 0);
  // Что в левой панели. На «Стиле» (телефон) она скрыта; на широком экране такой вкладки нет — там клипы
  const side = tab === "style" ? "clips" : tab;

  return (
    <div
      className={`studio flex h-dvh flex-col overflow-hidden ${phoneEdit ? "" : "max-lg:h-auto max-lg:min-h-dvh max-lg:overflow-visible"}`}
    >
      <ThemeColor color="#2a2c30" />
      {/* «Монтаж» на телефоне: вместо шапки — «Готово» и какой клип открыт */}
      {phoneEdit && (
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-3 lg:hidden">
          <button
            onClick={() => setPhoneEdit(false)}
            className="flex h-10 shrink-0 cursor-pointer items-center gap-1.5 rounded-md bg-signal px-3 text-[14px] font-semibold text-on-signal"
          >
            <Check className="h-4 w-4" aria-hidden="true" /> {t.focusDone}
          </button>
          <span className="min-w-0 truncate text-[13px] text-dim">
            {clip
              ? `${String(clipIndex + 1).padStart(2, "0")} · ${hooks[`${lang}:${clip.id}`] || hooks[`orig:${clip.id}`] || clip.title}`
              : t.wholeVideo}
          </span>
        </div>
      )}
      {/* На телефоне шапка — логотип и действия: имя файла и подписи кнопок уходят, иначе правая группа
          выталкивала страницу вбок. Действия остаются все, у кнопок-значков — имена для экранного диктора */}
      <header className={`flex h-12 shrink-0 items-center gap-2 border-b border-line px-3 sm:gap-3 sm:px-4 ${phoneEdit ? "max-lg:hidden" : ""}`}>
        <Link href="/" aria-label={t.home} className="logo-hover shrink-0 transition-opacity hover:opacity-85">
          <Wordmark className="h-4 sm:h-[18px]" />
        </Link>
        <span className="hidden h-4 w-px shrink-0 bg-line sm:block" aria-hidden="true" />
        <Film className="hidden h-4 w-4 shrink-0 text-faint sm:block" aria-hidden="true" />
        <span title={fileName} className="hidden min-w-0 truncate text-sm sm:inline">{projectTitle(fileName)}</span>
        {/* Проект сохраняется сам — показываем, что правки на месте (или что ждут связи) */}
        {saveStatus !== "idle" && (
          <span
            title={saveStatus === "error" ? t.saveErrorHint : user?.anon ? t.savedHintGuest : t.savedHint}
            className={`flex shrink-0 items-center gap-1 font-mono text-[11px] ${saveStatus === "error" ? "text-rec" : "text-faint"}`}
          >
            {saveStatus === "saving" ? (
              <LoaderCircle className="h-3 w-3 animate-spin" aria-hidden="true" />
            ) : saveStatus === "error" ? (
              <CloudOff className="h-3 w-3" aria-hidden="true" />
            ) : (
              <Check className="h-3 w-3" aria-hidden="true" />
            )}
            {/* Подпись — где в шапке есть место; на узком экране — значок с подсказкой */}
            <span className="hidden xl:inline">
              {saveStatus === "saving" ? t.saving : saveStatus === "error" ? t.saveError : t.saved}
            </span>
          </span>
        )}
        {/* Диктору — только когда что-то не так (каждое «Сохранено» вслух мешало бы) */}
        <span aria-live="polite" className="sr-only">
          {saveStatus === "error" ? t.saveErrorHint : ""}
        </span>
        <span className="hidden shrink-0 font-mono text-xs text-faint lg:inline">
          {formatTime(duration)} · {job?.language?.toUpperCase()} · {job?.device === "cuda" ? "GPU" : job?.device === "groq" ? "Cloud" : "CPU"}
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
          <button
            onClick={reset}
            title={t.newVideo}
            className="flex h-8 w-8 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-line-strong text-[13px] transition-colors hover:bg-raised md:w-auto md:px-2.5"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden md:inline">{t.newVideo}</span>
            <span className="sr-only md:hidden">{t.newVideo}</span>
          </button>
          <button
            onClick={() => downloadCover()}
            disabled={coverBusy}
            title={t.coverHint}
            className="flex h-8 w-8 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-line-strong text-[13px] transition-colors hover:bg-raised disabled:cursor-wait disabled:opacity-60 md:w-auto md:px-2.5"
          >
            {coverBusy ? (
              <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span className="hidden md:inline">{t.cover}</span>
            <span className="sr-only md:hidden">{t.cover}</span>
          </button>
          <button
            onClick={() => exportClip()}
            disabled={render?.status === "queued" || render?.status === "rendering"}
            className="flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md bg-signal px-2.5 text-[13px] font-semibold text-on-signal transition-opacity hover:opacity-90 disabled:opacity-60 sm:px-3"
          >
            {lockedNow ? <Lock className="h-3.5 w-3.5" aria-hidden="true" /> : <Download className="h-3.5 w-3.5" aria-hidden="true" />}
            <span className="sm:hidden">{lockedNow ? ta.header.unlockShort : ta.header.exportShort}</span>
            <span className="hidden sm:inline">{lockedNow ? t.unlockAll : clip ? t.exportClip : t.exportVideo}</span>
          </button>
          <LangSwitch compact className="sm:hidden" />
          <div className="hidden sm:block">
            <LangSwitch />
          </div>
          <UserMenu compact />
        </div>
      </header>
      {/* Проект изменили в другой вкладке или на другом устройстве: не перетираем молча — выбирает человек */}
      {conflict && conflict.id === job?.id && (
        <div role="alert" className={`flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-signal/40 bg-signal/10 px-3 py-2 text-[13px] sm:px-4 ${phoneEdit ? "max-lg:hidden" : ""}`}>
          <TriangleAlert className="h-4 w-4 shrink-0 text-signal" aria-hidden="true" />
          <span className="min-w-0 flex-1">{t.conflict}</span>
          <button onClick={takeTheirs} className="h-7 cursor-pointer rounded-md border border-line-strong px-2.5 transition-colors hover:bg-raised">
            {t.conflictTheirs}
          </button>
          <button onClick={keepMine} className="h-7 cursor-pointer rounded-md bg-signal px-2.5 font-medium text-on-signal transition-opacity hover:opacity-90">
            {t.conflictMine}
          </button>
        </div>
      )}

      {job?.speech && t.speechNotes[job.speech] && !noteHidden && (
        <div
          role="status"
          className={`flex items-start gap-3 border-b px-4 py-3 text-sm ${
            job.speech === "unclear" ? "border-line bg-panel" : "border-signal/30 bg-signal/[0.07]"
          } ${phoneEdit ? "max-lg:hidden" : ""}`}
        >
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-signal" aria-hidden="true" />
          <p className="text-dim">
            <span className="font-medium text-fg">{t.speechNotes[job.speech].title}.</span> {t.speechNotes[job.speech].text}
          </p>
          <button onClick={() => setNoteHidden(true)} className="ml-auto cursor-pointer text-faint hover:text-fg" aria-label={t.hide}>
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* На телефоне сетки нет (contents): превью, сразу под ним монтаж — резать, глядя на кадр, — потом вкладки.
          Порядок задают order-* у колонок и у блока монтажа */}
      <div className="grid min-h-0 flex-1 grid-cols-1 max-lg:contents lg:grid-cols-[320px_1fr_300px]">
        {/* Клипы и текст */}
        <section
          aria-label={t.clipsAndText}
          className={`order-3 flex min-h-0 flex-col border-line lg:order-1 lg:border-r ${phoneEdit ? "max-lg:hidden" : ""}`}
        >
          <div role="tablist" className="flex h-11 shrink-0 border-b border-line max-lg:border-t">
            {(
              [
                ["clips", t.tabClips(highlights.length)],
                ["text", t.tabText],
                ["overlays", <OverlayTabLabel key="overlays" count={overlays.length} />],
                ["style", t.tabStyle],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                role="tab"
                aria-selected={tab === k}
                onClick={() => setTab(k)}
                className={`relative flex-1 cursor-pointer font-mono text-[11px] uppercase tracking-wider transition-colors ${
                  tab === k ? "text-fg" : "text-faint hover:text-dim"
                } ${k === "style" ? "lg:hidden" : ""}`}
              >
                {label}
                {tab === k && <span className="absolute inset-x-4 bottom-0 h-0.5 bg-signal" />}
              </button>
            ))}
          </div>
          {/* relative — у прокручиваемых панелей: скрытые для глаз элементы (sr-only, absolute) иначе
              привязываются к странице и растягивают её вниз пустым чёрным полем */}
          <div className={`relative min-h-0 flex-1 overflow-y-auto ${tab === "style" ? "max-lg:hidden" : ""}`}>
            {side === "clips" ? (
              <ul>
                {(exportLimit != null || job?.trial) && (
                  <li className="border-b border-line px-4 py-2 text-[12px] text-faint">
                    {job?.trial ? t.trialNote : t.freeCounter(Math.min(exported.length, exportLimit ?? 0), exportLimit ?? 0)}
                  </li>
                )}
                {highlights.length > 1 && (
                  <li className="border-b border-line p-3">
                    <button
                      onClick={() => exportAll()}
                      disabled={Boolean(batch?.running)}
                      title={t.exportAllHint(highlights.length)}
                      className="flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-signal/60 text-[13px] font-semibold transition-colors hover:bg-signal/10 disabled:cursor-wait disabled:opacity-60"
                    >
                      {canBundle(user) ? (
                        <Download className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {t.exportAll}
                      <span className="font-mono text-[11px] font-normal text-faint">{highlights.length}</span>
                      {!canBundle(user) && (
                        <span className="rounded bg-raised px-1 font-mono text-[10px] font-normal uppercase tracking-wider text-dim">
                          Studio
                        </span>
                      )}
                    </button>
                  </li>
                )}
                {highlights.map((h, i) => {
                  const on = h.id === selected;
                  // Границы и длина — с обрезкой и вырезками из «Монтажа», с тизером «Холодного начала» и скоростью
                  const r = clipRange(h);
                  const cutSec = cutLength(normCuts(cuts[String(h.id)], r.start, r.end));
                  const cold = colds[String(h.id)];
                  const coldSec = cold ? Math.min(cold.end - cold.start, 4) : 0;
                  const edited = Boolean(trims[h.id]) || cutSec > 0;
                  const locked = lockedFor(r.start, r.end);
                  return (
                    <li key={h.id}>
                      <button
                        onClick={() => selectClip(h.id)}
                        className={`relative flex w-full cursor-pointer gap-3 border-b border-line px-4 py-3.5 text-left transition-colors ${
                          on ? "bg-panel" : "hover:bg-panel/60"
                        }`}
                      >
                        {on && <span className="absolute inset-y-0 left-0 w-0.5 bg-signal" aria-hidden="true" />}
                        <span className="font-mono text-[11px] text-faint">{String(i + 1).padStart(2, "0")}</span>
                        <span className="min-w-0 flex-1">
                          <span className={`block text-[15px] leading-snug ${on ? "text-fg" : "text-dim"}`}>
                            {hooks[`${lang}:${h.id}`] || hooks[`orig:${h.id}`] || h.title}
                          </span>
                          <span className="mt-1 flex items-center gap-1 font-mono text-[11px] text-faint">
                            {formatTime(r.start)}–{formatTime(r.end)} · {Math.round((r.end - r.start - cutSec + coldSec) / speed)} {t.sec}
                            {edited && <Scissors className="h-3 w-3 text-signal/80" aria-hidden="true" />}
                            {cold && <Zap className="h-3 w-3 fill-electric text-electric" aria-label={ta.cold.title} />}
                          </span>
                        </span>
                        <span
                          title={t.hookScore}
                          className={`h-fit shrink-0 rounded px-1 font-mono text-[11px] ${
                            on ? "bg-signal text-on-signal" : "bg-raised text-dim"
                          }`}
                        >
                          {h.score}
                        </span>
                        {locked && <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-faint" aria-label={t.unlockAll} />}
                      </button>
                    </li>
                  );
                })}
                <li>
                  <button
                    onClick={() => selectClip("all")}
                    className={`relative flex w-full cursor-pointer items-center gap-3 px-4 py-3.5 text-left text-sm transition-colors ${
                      selected === "all" ? "bg-panel text-fg" : "text-dim hover:bg-panel/60"
                    }`}
                  >
                    {selected === "all" && <span className="absolute inset-y-0 left-0 w-0.5 bg-signal" />}
                    <Sparkles className="h-4 w-4 text-faint" aria-hidden="true" />
                    {t.wholeVideo}
                  </button>
                </li>
                {highlights.length === 0 && (
                  <li className="px-4 py-6 text-sm leading-relaxed text-dim">
                    {job?.speech === "no_speech" || job?.speech === "no_audio" ? t.noClipsNoSpeech : t.noClipsShort}
                  </li>
                )}
              </ul>
            ) : side === "overlays" ? (
              <OverlayPanel
                overlays={overlays}
                selected={ov.selected}
                onSelect={ov.select}
                onAdd={ov.add}
                onChange={ov.update}
                onRemove={ov.remove}
                onDuplicate={ov.duplicate}
                rangeStart={range.start}
                rangeEnd={range.end}
                intervals={intervals}
                duration={duration || job?.duration || 0}
                now={playerTime}
                onSeek={seekSubs}
                accent={s.accent}
              />
            ) : (
              <PhraseList
                list={subs.list}
                rangeStart={range.start}
                rangeEnd={range.end}
                duration={duration || job?.duration || 0}
                activeId={active?.id ?? null}
                playing={playing}
                removeFillers={s.removeFillers}
                edited={subs.edited}
                canUndo={subs.canUndo}
                onChange={subs.change}
                onUndo={subs.undo}
                onReset={subs.reset}
                onSeek={seekSubs}
                now={playerTime}
              />
            )}
          </div>
        </section>

        {/* Превью. На телефоне — компактное: вместе с кнопками резки и таймлайном влезает в один экран
            (высота экрана минус шапка и монтаж, но не меньше 280 px — иначе в лежачем телефоне кадр не разглядеть) */}
        <section
          aria-label={t.preview}
          className={`order-1 flex min-h-0 flex-col items-center justify-center gap-3 studio-mat p-6 max-lg:gap-2 max-lg:px-3 max-lg:py-2 lg:order-2 ${
            phoneEdit ? "max-lg:flex-1" : ""
          }`}
        >
          {/* Какой клип открыт и сколько их всего: видно, что из видео вышло несколько рилсов, и их можно листать.
              В «Монтаже» на телефоне это уже написано сверху — место отдаём кадру (обёртка — только ради max-lg:hidden) */}
          {highlights.length > 1 && (
            <div className={`flex w-full justify-center ${phoneEdit ? "max-lg:hidden" : ""}`}>
              <ClipSwitcher
                index={clipIndex + 1}
                total={highlights.length}
                title={clip ? hooks[`${lang}:${clip.id}`] || hooks[`orig:${clip.id}`] || clip.title : ""}
                onPrev={() => clipIndex > 0 && selectClip(highlights[clipIndex - 1].id)}
                onNext={() => clipIndex < highlights.length - 1 && selectClip(highlights[clipIndex + 1].id)}
                onAll={() => setFound(true)}
              />
            </div>
          )}
          <div
            ref={previewBox}
            className={
              s.aspect === "16:9"
                ? "relative aspect-video w-full max-w-[880px] max-lg:max-w-[calc(clamp(280px,100dvh_-_400px,440px)*16/9)]"
                : s.aspect === "1:1"
                  ? "relative aspect-square h-full max-h-[620px] min-h-[360px] max-lg:h-auto max-lg:min-h-0 max-lg:w-[min(100%,clamp(280px,100dvh_-_400px,440px))]"
                  : phoneEdit
                    ? "relative aspect-[9/16] h-full max-h-[680px] min-h-[420px] max-lg:min-h-0 max-lg:max-w-full"
                    : "relative aspect-[9/16] h-full max-h-[680px] min-h-[420px] max-lg:h-[clamp(280px,100dvh_-_400px,560px)] max-lg:min-h-0 max-lg:max-w-full"
            }
          >
            {videoUrl && (
              <Preview
                videoRef={videoRef}
                videoUrl={videoUrl}
                playing={playing}
                onToggle={togglePlay}
                onPlaying={(p) => {
                  setPlaying(p);
                  // Встали на паузу — время ровно по кадру (иначе S и X сразу после паузы смотрят на старое)
                  if (!p && videoRef.current) setTime(videoRef.current.currentTime);
                }}
                onLoaded={() => {
                  const d = videoRef.current?.duration ?? 0;
                  setDuration(Number.isFinite(d) && d > 0 ? d : (job?.duration ?? 0));
                  if (videoRef.current && clip) videoRef.current.currentTime = range.start;
                }}
                onTime={(t) => !playing && setTime(t)}
                // в титре-концовке «Кино» субтитров нет — как в движке
                phrase={endcardNow ? undefined : active}
                activeWord={activeWord}
                zoom={split ? 1 : zoom}
                focus={focus}
                frame={frame}
                faceY={splitNow ? (streamCam ? seam / 2 : canvas.w > canvas.h ? 0.52 : 0.26) : faceOut}
                split={splitNow}
                seam={seam}
                hookAt={streamCam ? streamTopPx(canvas.h) + STREAM_HOOK_GAP : null}
                canvas={canvas}
                style={
                  // «Кино»: фраза цитаты — курсивом, как в движке (середина фразы внутри окна цитаты)
                  cinemaQ && active && (active.words[0].start + active.words[active.words.length - 1].end) / 2 >= cinemaQ.start &&
                  (active.words[0].start + active.words[active.words.length - 1].end) / 2 <= cinemaQ.end
                    ? "quote"
                    : s.style
                }
                vars={vars}
                size={s.size}
                captionY={s.captionY}
                objectPosition={objectPosition}
                hook={hookOn && outNow < hookEnd ? hookText.trim() : null}
                hookOpacity={Math.min(1, Math.max(0, (hookEnd - outNow) / 0.15))}
                progress={s.progressBar && outTotal > 0 ? outNow / outTotal : null}
                emoji={s.emoji}
                scale={scale}
                watermark={!isPaidPlan(user?.plan, user?.anon) || s.badge}
                look={cinema ? "cinema" : null}
                bw={!!cinemaQ && time >= cinemaQ.start && time <= cinemaQ.end}
                callout={
                  cinemaNow ? { label: localizeLabel(cinemaNow.label, capsRu), t: time - (cinemaNow.at - CALLOUT_LEAD) } : null
                }
                brolls={brollThemes}
                brollStock={stockFor}
                broll={brollNow}
                freeze={freezeNow}
                rate={speed}
                endcard={endcardNow}
                flash={flashNow}
                fade={
                  // Время всего ролика до ускорения: из темноты в начале тизера (если он есть), в темноту в конце —
                  // как fade в движке. На паузе кадр не прячем в темноту
                  cinema && playing && reelTotal > 0
                    ? Math.max(0, 1 - (reelNow * speed) / CINEMA_FADE_IN, 1 - ((reelTotal - reelNow) * speed) / CINEMA_FADE_OUT)
                    : 0
                }
              >
                {flash > 0 && <ColdFlash key={flash} />}
              </Preview>
            )}
            {videoUrl && (
              <OverlayLayer
                overlays={overlays}
                selected={ov.selected}
                onSelect={(id, fromPreview) => {
                  ov.select(id);
                  if (id && fromPreview) setTab("overlays"); // взяли надпись на кадре — рядом её настройки
                }}
                onChange={ov.update}
                time={time}
                intervals={intervals}
                canvas={canvas}
                onGrab={() => videoRef.current?.pause()}
                removed={ov.removed}
                onUndo={ov.undoRemove}
                accent={s.accent}
              />
            )}
          </div>
        </section>

        {/* Настройки. На телефоне — под вкладками, когда выбран «Стиль» */}
        <aside
          aria-label={t.settings}
          className={`relative order-4 overflow-y-auto border-line lg:order-3 lg:border-l ${tab === "style" && !phoneEdit ? "" : "max-lg:hidden"}`}
        >
          <Inspector
            s={s}
            set={set}
            vars={vars}
            hook={hookText}
            onHook={(v) => setHooks((h) => ({ ...h, [hookKey]: v }))}
            hasFace={faceX != null}
            speakers={canSplit ? (job?.speakers?.length ?? 0) : 0}
            facecam={Boolean(job?.facecam)}
            speakerMode={job?.track?.mode === "speaker"}
            sourceAspect={job?.width && job?.height ? job.width / job.height : 16 / 9}
            langs={job?.speech === "no_speech" || job?.speech === "no_audio" ? [] : langOptions}
            lang={lang}
            onLang={chooseLang}
            translating={translating}
            langError={langError}
            plan={user?.anon ? undefined : user?.plan}
            clipLength={teaserLen + outTotal}
            hookIdeas={lang === "orig" ? clipIdeas : null}
            onHookIdeas={lang === "orig" && clip ? moreIdeas : undefined}
            hookIdeasBusy={ideasBusy}
            hookIdeasError={ideasError?.key === ideasKey ? ideasError.text : ""}
          />
        </aside>
      </div>

      {/* Таймлайн всего ролика. На телефоне — сразу под превью (order-2), над вкладками */}
      <div className="shrink-0 border-t border-line bg-panel px-3 pb-3 pt-2 max-lg:order-2 sm:px-4">
        <MontagePanel
          clip={Boolean(clip)}
          start={range.start}
          end={range.end}
          kept={range.end - range.start - cutLength(clipCuts)}
          trimmed={Boolean(clip && trims[clip.id])}
          seg={curPiece}
          atSplit={atSplit}
          pieces={pieces.length}
          canUndo={canUndoCut}
          undoFirst={cutUndoFirst}
          onSplit={splitHere}
          onSegment={togglePiece}
          onUndo={undoCut}
          onNudge={(edge, d) => onTrim(edge, (edge === "in" ? range.start : range.end) + d)}
          onSet={(edge, at) => onTrim(edge, at)}
          silent={silentAdds}
          onReset={resetTrim}
          onSeek={seek}
          speed={speed}
          cold={coldView}
          onCold={coldToggle}
          onColdNext={coldNext}
          onColdPick={setColdPick}
          onColdPhrase={coldPhrase}
        />
        <div className="mb-2 flex items-center gap-3">
          <button
            onClick={togglePlay}
            aria-label={playing ? t.pause : t.play}
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md transition-colors hover:bg-raised pointer-coarse:h-10 pointer-coarse:w-10"
          >
            {playing ? (
              <Pause className="h-4 w-4 fill-fg" aria-hidden="true" />
            ) : (
              <Play className="h-4 w-4 fill-fg" aria-hidden="true" />
            )}
          </button>
          {/* Телефон, «Монтаж»: шаг по 0,1 с — точно поставить курсор под разрез пальцем трудно */}
          {phoneEdit && (
            <div className="flex items-center gap-1 lg:hidden">
              {([-0.1, 0.1] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => {
                    const to = Math.min(Math.max((videoRef.current?.currentTime ?? time) + d, 0), duration);
                    seek(to);
                    tlZoom.reveal(to);
                  }}
                  aria-label={d < 0 ? t.stepBack : t.stepFwd}
                  className="flex h-10 min-w-11 cursor-pointer items-center justify-center rounded-md border border-line-strong px-2 font-mono text-[12px] text-dim active:bg-raised"
                >
                  {d < 0 ? "−0,1" : "+0,1"}
                </button>
              ))}
            </div>
          )}
          <span className="font-mono text-xs tabular-nums">
            {formatTime(reelNow, true)} <span className="text-faint">/ {formatTime(reelTotal)}</span>
          </span>
          {!phoneEdit && (
            <button
              type="button"
              onClick={() => setPhoneEdit(true)}
              title={t.focusEnterHint}
              className="flex h-9 cursor-pointer items-center gap-1.5 rounded-md border border-signal/60 px-2.5 text-[13px] font-semibold text-fg lg:hidden"
            >
              <Scissors className="h-4 w-4" aria-hidden="true" /> {t.focusEnter}
            </button>
          )}
          {teaserNow && (
            <span className="rounded bg-electric px-1.5 py-0.5 font-mono text-[10px] uppercase text-white">{ta.cold.badge}</span>
          )}
          {speed > 1 && (
            <span className="rounded bg-raised px-1.5 py-0.5 font-mono text-[10px] text-fg">{speedLabel(speed, locale)}</span>
          )}
          {outTotal < range.end - range.start - 0.3 && (
            <span className="hidden rounded bg-raised px-1.5 py-0.5 font-mono text-[10px] text-dim sm:inline">
              {t.cutBadge((range.end - range.start - outTotal).toFixed(1))}
            </span>
          )}
          <div className="ml-auto flex items-center gap-3">
            <span className="hidden font-mono text-[11px] text-faint xl:inline">{t.spaceHint}</span>
            <ZoomControls zoom={tlZoom} hasClip={Boolean(clip)} />
          </div>
        </div>
        {/* Окно таймлайна: волна видимого куска — холстом, дорожка внутри растянута под зум и сдвинута */}
        <div ref={viewportRef} className="relative overflow-hidden">
        <WaveCanvas
          peaks={peaks}
          duration={duration}
          view={tlZoom.view}
          highlight={waveLit}
          className={`pointer-events-none absolute inset-x-0 top-0 ${WAVE_H} w-full text-line-strong`}
        />
        <div
          ref={timelineRef}
          id="timeline"
          role="slider"
          tabIndex={0}
          aria-label={t.playhead}
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(time)}
          // Диктору — время и на каком куске курсор (разрезы и удалённое на таймлайне видно только глазами)
          aria-valuetext={
            formatTime(time, true) +
            (pieces.length > 1 && curPiece
              ? ` — ${montage[locale].pieceOf(pieces.indexOf(curPiece) + 1, pieces.length)}${curPiece.removed ? `, ${montage[locale].pieceRemoved}` : ""}`
              : "")
          }
          onPointerDown={(e) => {
            if (pinching.current) return; // второй палец — это зум, а не перемотка
            // Выбирают фразу для тизера — щелчок выбирает фразу, а не перематывает
            if (coldPick) return coldPickAt(e.clientX);
            e.currentTarget.setPointerCapture(e.pointerId);
            seekFromPointer(e.clientX);
          }}
          onPointerMove={(e) => e.buttons === 1 && !coldPick && !pinching.current && seekFromPointer(e.clientX)}
          onKeyDown={(e) => {
            const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
            if (!d) return;
            e.preventDefault();
            const to = (videoRef.current?.currentTime ?? time) + d * (e.shiftKey ? 1 : 0.1);
            seek(to);
            tlZoom.reveal(to);
          }}
          className={`relative touch-none select-none ${coldPick ? "cursor-crosshair" : "cursor-pointer"}`}
          style={
            duration
              ? {
                  width: `${(duration / (tlZoom.view.v1 - tlZoom.view.v0)) * 100}%`,
                  marginLeft: `${(-tlZoom.view.v0 / (tlZoom.view.v1 - tlZoom.view.v0)) * 100}%`,
                }
              : undefined
          }
        >
          {/* место под волну: её рисует холст окна */}
          <div className={WAVE_H} aria-hidden="true" />
          <SpeechLane duration={duration} spans={speechSpans} />
          <CutOverlay duration={duration} cuts={clipCuts} splits={clipSplits} active={pieces.length > 1 ? curPiece : null} />
          <ColdOverlay duration={duration} range={coldRange} phrases={coldPhrases} />
          {coldRange && !coldPick && duration > 0 && (
            <ColdHandles
              track={timelineRef}
              duration={duration}
              start={coldRange.start}
              end={coldRange.end}
              onAdjust={coldAdjust}
              onGrab={() => {
                videoRef.current?.pause();
                tlZoom.set(tlZoom.view); // пока тянут, окно стоит
              }}
              onTap={seekFromPointer}
            />
          )}
          {/* Клипы на шкале; пальцем по ним попасть легче — на сенсорном экране полоска чуть выше */}
          <div className="relative mt-1 h-5 pointer-coarse:h-6">
            {highlights.map((h, i) => {
              const r = clipRange(h);
              return (
                <button
                  key={h.id}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => selectClip(h.id)}
                  title={hooks[`${lang}:${h.id}`] || hooks[`orig:${h.id}`] || h.title}
                  className={`absolute top-0 h-full cursor-pointer overflow-hidden rounded-[3px] border px-1 text-left font-mono text-[10px] leading-[18px] transition-colors pointer-coarse:leading-[22px] ${
                    h.id === selected ? "z-[1] border-signal bg-signal/20 text-fg" : "border-line bg-raised text-faint hover:text-dim"
                  }`}
                  style={{
                    left: `${(r.start / (duration || 1)) * 100}%`,
                    width: `max(18px, calc(${((r.end - r.start) / (duration || 1)) * 100}% - 2px))`,
                  }}
                >
                  {String(i + 1).padStart(2, "0")}
                </button>
              );
            })}
          </div>
          {clip && duration > 0 && (
            <TrimHandles
              track={timelineRef}
              duration={duration}
              start={range.start}
              end={range.end}
              onTrim={(edge, at, snap) => {
                onTrim(edge, at, snap);
                tlZoom.reveal(at); // дотянули до края окна — окно едет следом
              }}
              onGrab={() => {
                videoRef.current?.pause();
                tlZoom.set(tlZoom.view); // пока тянут, окно стоит (а не подстраивается под новые края)
              }}
            />
          )}
          <div className="pointer-events-none absolute -top-1 bottom-0 w-px bg-fg" style={{ left: `${playhead * 100}%` }}>
            <div className="absolute -left-[4px] -top-0.5 h-2 w-[9px] rounded-sm bg-fg" />
          </div>
        </div>
        </div>
        <ZoomOverview zoom={tlZoom} duration={duration} clip={clip ? range : null} />
      </div>

      {s.music && <audio ref={musicRef} src={musicUrl(s.music)} loop preload="auto" hidden />}
      {authAsk && <AuthModal reason={authAsk.reason} onClose={() => setAuthAsk(null)} onSuccess={afterAuth} />}
      {found && highlights.length > 0 && (
        <ClipsFound
          // Те же название, длина (с вырезками, тизером и скоростью) и замок Free, что в списке клипов
          clips={highlights.map((h, i): ClipCard => {
            const r = clipRange(h);
            const cutSec = cutLength(normCuts(cuts[String(h.id)], r.start, r.end));
            const cold = colds[String(h.id)];
            const coldSec = cold ? Math.min(cold.end - cold.start, 4) : 0;
            return {
              id: h.id,
              n: i + 1,
              title: hooks[`${lang}:${h.id}`] || hooks[`orig:${h.id}`] || h.title,
              start: r.start,
              end: r.end,
              seconds: Math.round((r.end - r.start - cutSec + coldSec) / speed),
              score: h.score,
              locked: lockedFor(r.start, r.end),
            };
          })}
          selected={selected}
          bundle={canBundle(user)}
          busy={Boolean(batch?.running)}
          onPick={(id) => {
            setFound(false);
            selectClip(id);
          }}
          onAll={() => {
            setFound(false);
            void exportAll();
          }}
          onClose={() => setFound(false)}
        />
      )}
      {render && (
        <ExportDialog
          render={render}
          aspect={s.aspect}
          wake={wake}
          title={clip ? hooks[`${lang}:${clip.id}`] || hooks[`orig:${clip.id}`] || clip.title : ""}
          onClose={() => setRender(null)}
          onRetry={() => exportClip()}
        />
      )}
      {batch?.open && (
        <BatchDialog
          key={batch.run}
          batch={batch}
          wake={wake}
          onStop={() => {
            batchStop.current = true;
            setBatch((b) => (b ? { ...b, stopping: true } : b));
          }}
          onContinue={() => exportAll()}
          onZip={() =>
            prepareBundle(
              batch.jobId,
              batch.items.map((i) => (i.status === "done" && i.rid) || ""),
            )
          }
          onMissing={recheckBatch}
          onClose={() => setBatch((b) => (b ? { ...b, open: false } : b))}
        />
      )}
      {paywall && <Paywall {...paywall} studio={paywall.studio ?? user?.plan === "pro"} onClose={() => setPaywall(null)} />}
    </div>
  );
}

/** Строка браузера (телефон, Safari) — цвета стола: в монтажной графит, на стартовом экране — крафт из PAPER_VIEWPORT */
function ThemeColor({ color }: { color: string }) {
  useEffect(() => {
    const metas = [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')];
    const prev = metas.map((m) => m.content);
    for (const m of metas) m.content = color;
    return () => metas.forEach((m, i) => (m.content = prev[i]));
  }, [color]);
  return null;
}

/** Упёрлись в лимит тарифа (клипы во Free, видео за сутки, минуты за месяц) — объясняем и сразу предлагаем Pro или Studio. */
function Paywall({ title, text, studio, onClose }: { title: string; text: string; studio?: boolean; onClose: () => void }) {
  const t = editor[useLocale()];
  return (
    <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-5 backdrop-blur-sm">
      <div className="sheet-paper w-full max-w-md rounded-md p-6">
        <span className="sheet-tape" aria-hidden="true" />
        <div className="flex items-start justify-between gap-4">
          <h2 className="text-xl font-extrabold leading-tight">{title}</h2>
          <button onClick={onClose} aria-label={t.close} className="cursor-pointer text-dim hover:text-fg">
            <X className="h-5 w-5" />
          </button>
        </div>
        <p className="mt-2 text-[15px] leading-relaxed text-dim">{text}</p>
        {/* На Pro упёрлись в лимит — следующая ступень Studio, её и предлагаем сразу */}
        <BuyPro className="mt-6" initial={studio ? "studio" : "pro"} />
      </div>
    </div>
  );
}

function ExportDialog({
  render,
  aspect,
  wake,
  title,
  onClose,
  onRetry,
}: {
  render: RenderState;
  /** Название клипа (хук) — подпись на странице ссылки */
  title: string;
  /** Формат клипа — чтобы плеер был нужной формы */
  aspect: Aspect;
  /** Состояние движка в Vercel Sandbox: не проснулся из-за лимита или ошибки — объясняем это, а не «движок недоступен» */
  wake: WakeState | null;
  onClose: () => void;
  onRetry: () => void;
}) {
  const t = editor[useLocale()];
  const busy = render.status === "queued" || render.status === "rendering";
  const down = wake?.state === "quota" || wake?.state === "failed" ? wake : null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t.exportTitle}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-5 backdrop-blur-sm"
    >
      <div className="sheet-paper w-full max-w-sm rounded-md p-6">
        <span className="sheet-tape" aria-hidden="true" />
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-medium">
            {busy ? t.rendering : render.status === "done" ? t.done : t.failed}
          </h2>
          {!busy && (
            <button onClick={onClose} aria-label={t.close} className="cursor-pointer text-faint hover:text-fg">
              <X className="h-5 w-5" />
            </button>
          )}
        </div>

        {busy && (
          <>
            <p className="mt-1 text-sm text-dim">{t.renderSpec}</p>
            {/* Пока клип собирается — заставка в той же рамке, где он потом появится */}
            <LogoSting
              variant={aspect === "16:9" ? "wide" : "tall"}
              className={`mx-auto mt-4 rounded-lg ${
                aspect === "16:9" ? "aspect-video w-full" : aspect === "1:1" ? "aspect-square w-full max-w-[52vh]" : "aspect-[9/16] h-[52vh] max-w-full"
              }`}
            />
            <div className="mt-6 h-1 overflow-hidden rounded bg-line">
              <div className="h-full bg-signal transition-[width] duration-300" style={{ width: `${render.progress * 100}%` }} />
            </div>
            <p className="mt-2 text-right font-mono text-xs text-faint">{Math.round(render.progress * 100)}%</p>
          </>
        )}

        {render.status === "done" && (
          <>
            <video
              src={renderFileUrl(render.id)}
              controls
              autoPlay
              playsInline
              className={`mx-auto mt-4 max-h-[52vh] max-w-full rounded-lg bg-black ${
                aspect === "16:9" ? "aspect-video" : aspect === "1:1" ? "aspect-square" : "aspect-[9/16]"
              }`}
            />
            <a
              href={renderFileUrl(render.id)}
              download
              onClick={() => trackGoal("download")}
              className="mt-5 flex h-11 items-center justify-center gap-2 rounded-lg bg-signal font-semibold text-on-signal transition-opacity hover:opacity-90"
            >
              <Download className="h-4 w-4" aria-hidden="true" /> {t.downloadMp4(render.duration?.toFixed(0) ?? "")}
            </a>
            {/* Ссылка на клип — страница с плеером (если хранилище подключено и человек вошёл) */}
            <ShareClip renderId={render.id} title={title} />
          </>
        )}

        {render.status === "error" && (
          <>
            {down && (
              <div className="mt-3 flex items-start gap-3">
                <TriangleAlert className="mt-0.5 h-5 w-5 shrink-0 text-signal" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="font-medium">{down.state === "quota" ? t.quotaTitle : t.setupFailedTitle}</p>
                  <p className="mt-1 text-sm leading-relaxed text-dim">
                    {down.state === "quota" ? t.quotaText : t.setupFailedText}
                  </p>
                </div>
              </div>
            )}
            {/* Движок не проснулся — хватит объяснения выше (сырые подробности сервера — в консоли), иначе — ошибка экспорта */}
            {!down && render.error && (
              <p className="mt-3 max-h-40 overflow-auto rounded-md bg-raised p-3 font-mono text-xs leading-relaxed text-dim">
                {render.error}
              </p>
            )}
            <button
              onClick={onRetry}
              className="mt-4 flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-line-strong text-sm hover:bg-raised"
            >
              <RotateCw className="h-4 w-4" aria-hidden="true" /> {t.retry}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/** «Скачать все»: клипы собираются по очереди, затем — один ZIP с готовыми. */
function BatchDialog({
  batch,
  wake,
  onStop,
  onContinue,
  onZip,
  onMissing,
  onClose,
}: {
  batch: Batch;
  wake: WakeState | null;
  onStop: () => void;
  onContinue: () => void;
  /** Будит движок, проверяет архив и отдаёт ссылку на скачивание */
  onZip: () => Promise<string>;
  /** Архив сказал «часть клипов не найдена» — перепроверить, какие пропали */
  onMissing: () => void;
  onClose: () => void;
}) {
  const t = editor[useLocale()];
  const [zip, setZip] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const { items, running, stopping } = batch;
  const n = items.length;
  const done = items.filter((i) => i.status === "done" && i.rid);
  const left = n - done.length;
  const cur = items.findIndex((i) => i.status === "rendering");
  const progress = (done.length + (cur >= 0 ? items[cur].progress : 0)) / Math.max(n, 1);
  const down = !running && (wake?.state === "quota" || wake?.state === "failed") ? wake : null;
  const failed = items.find((i) => i.status === "error" && i.error);
  // Сборка идёт — уход со страницы её оборвёт: браузер переспросит
  useEffect(() => {
    if (!running) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [running]);

  async function download() {
    setZip({ busy: true, error: null });
    try {
      const url = await onZip();
      // Ответ движка уже проверен — по ссылке придёт файл, и вкладка с редактором останется на месте
      const a = document.createElement("a");
      a.href = url;
      a.rel = "noopener";
      document.body.appendChild(a);
      a.click();
      a.remove();
      trackGoal("download");
      setZip({ busy: false, error: null });
    } catch (e) {
      setZip({ busy: false, error: e instanceof Error ? e.message : t.errGeneric });
      if (e instanceof EngineError && e.status === 404) onMissing();
    }
  }

  const title = running
    ? stopping
      ? t.allStopping
      : t.allBusy(cur >= 0 ? cur + 1 : Math.min(done.length + 1, n), n)
    : left === 0
      ? t.allDone(n)
      : batch.stopped && !items.some((i) => i.status === "error")
        ? t.allStopped
        : t.allPartial(done.length, n);
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t.exportAll}
      className="fixed inset-0 z-50 flex overflow-y-auto bg-black/70 p-5 backdrop-blur-sm"
    >
      {/* m-auto, а не items-center: на низком экране окно прокручивается целиком и верх не обрезается */}
      <div className="sheet-paper m-auto w-full max-w-md rounded-md p-6">
        <span className="sheet-tape" aria-hidden="true" />
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-lg font-medium" aria-live="polite">
            {title}
          </h2>
          {!running && (
            <button onClick={onClose} aria-label={t.close} className="cursor-pointer text-faint hover:text-fg">
              <X className="h-5 w-5" />
            </button>
          )}
        </div>
        {running && <p className="mt-1 text-sm text-dim">{t.allNote}</p>}

        <div className="mt-5 h-1 overflow-hidden rounded bg-line">
          <div className="h-full bg-signal transition-[width] duration-300" style={{ width: `${progress * 100}%` }} />
        </div>

        <ul className="relative mt-4 max-h-[40vh] min-h-12 overflow-y-auto rounded-lg border border-line">
          {items.map((it, i) => (
            <li key={it.id} className="flex items-center gap-3 border-b border-line px-3 py-2.5 text-sm last:border-b-0">
              <span className="font-mono text-[11px] text-faint">{String(i + 1).padStart(2, "0")}</span>
              <span className={`min-w-0 flex-1 truncate ${it.status === "done" ? "text-fg" : "text-dim"}`} title={it.error ?? it.title}>
                {it.title}
              </span>
              {it.status === "done" && <Check className="h-4 w-4 shrink-0 text-signal" aria-label={t.done} />}
              {it.status === "rendering" && (
                <span className="flex shrink-0 items-center gap-1.5 font-mono text-[11px] text-dim">
                  {Math.round(it.progress * 100)}%
                  <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
                </span>
              )}
              {it.status === "error" && <TriangleAlert className="h-4 w-4 shrink-0 text-signal" aria-label={it.error ?? t.failed} />}
              {it.status === "waiting" && <Clock className="h-4 w-4 shrink-0 text-faint" aria-label={t.allWaiting} />}
            </li>
          ))}
        </ul>

        {down && (
          <div className="mt-4 flex items-start gap-3">
            <TriangleAlert className="mt-0.5 h-5 w-5 shrink-0 text-signal" aria-hidden="true" />
            <div className="min-w-0">
              <p className="font-medium">{down.state === "quota" ? t.quotaTitle : t.setupFailedTitle}</p>
              <p className="mt-1 text-sm leading-relaxed text-dim">{down.state === "quota" ? t.quotaText : t.setupFailedText}</p>
            </div>
          </div>
        )}
        {/* Почему не собралось или не скачалось: ошибка архива, иначе первая ошибка клипа (остальные — в подсказке у строки) */}
        {!running && !down && (zip.error || failed?.error) && (
          <p role="alert" className="mt-3 max-h-24 overflow-auto rounded-md bg-raised p-3 font-mono text-xs leading-relaxed text-dim">
            {zip.error || failed?.error}
          </p>
        )}

        {running ? (
          <button
            autoFocus
            onClick={onStop}
            disabled={stopping}
            className="mt-5 flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-line-strong text-sm hover:bg-raised disabled:cursor-wait disabled:opacity-60"
          >
            {stopping ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" /> : <X className="h-4 w-4" aria-hidden="true" />}
            {t.allStop}
          </button>
        ) : (
          <>
            {done.length > 0 && (
              <>
                <button
                  autoFocus
                  onClick={download}
                  disabled={zip.busy}
                  className="mt-5 flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-signal font-semibold text-on-signal transition-opacity hover:opacity-90 disabled:cursor-wait disabled:opacity-70"
                >
                  {zip.busy ? (
                    <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Download className="h-4 w-4" aria-hidden="true" />
                  )}
                  {zip.busy ? t.allZipBusy : t.allZip(done.length)}
                </button>
                <p className="mt-2 text-center text-xs text-faint">{t.allZipHint}</p>
              </>
            )}
            {left > 0 && (
              <button
                onClick={onContinue}
                disabled={zip.busy}
                className="mt-3 flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-line-strong text-sm hover:bg-raised disabled:opacity-60"
              >
                <RotateCw className="h-4 w-4" aria-hidden="true" /> {t.allContinue(left)}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** Движок в Vercel Sandbox ставится (первый раз) или просыпается — что происходит и сколько ждать. */
function WakePanel({ wake }: { wake: Extract<WakeState, { state: "installing" | "starting" }> }) {
  const t = editor[useLocale()];
  const installing = wake.state === "installing";
  const steps = Object.keys(t.wakeSteps);
  const current = installing ? Math.max(steps.indexOf(wake.step), 0) : -1;
  return (
    <div className="mt-8 rounded-xl border border-line-strong bg-panel p-6" role="status" aria-live="polite">
      <div className="flex items-start gap-3">
        <LoaderCircle className="mt-0.5 h-5 w-5 shrink-0 animate-spin text-signal" aria-hidden="true" />
        <div className="min-w-0">
          <p className="font-medium">{installing ? t.wakeInstallTitle : t.wakeStartTitle}</p>
          <p className="mt-1 text-sm leading-relaxed text-dim">{installing ? t.wakeInstallText : t.wakeStartText}</p>
          {installing && (
            <ol className="mt-4 space-y-1.5 text-sm">
              {steps.map((key, i) => (
                <li key={key} className={`flex items-center gap-2 ${i < current ? "text-dim" : i === current ? "text-fg" : "text-faint"}`}>
                  {i < current ? (
                    <Check className="h-4 w-4 text-[#34d399]" aria-hidden="true" />
                  ) : i === current ? (
                    <LoaderCircle className="h-4 w-4 animate-spin text-signal" aria-hidden="true" />
                  ) : (
                    <span className="h-4 w-4 rounded-full border border-line-strong" aria-hidden="true" />
                  )}
                  {t.wakeSteps[key]}
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </div>
  );
}

function EngineBadge({ ok, wake }: { ok: boolean | null; wake?: WakeState | null }) {
  const t = editor[useLocale()];
  // Vercel Sandbox: машина ставится, просыпается или спит (проснётся по первому действию)
  const waiting =
    wake?.state === "installing" ? t.engineInstalling : wake?.state === "starting" ? t.engineStarting : null;
  const asleep = ok && wake?.state === "asleep";
  // Последнее пробуждение не удалось — это «офлайн», даже если проверка при открытии страницы прошла
  const down = wake?.state === "failed" || wake?.state === "quota" || wake?.state === "unavailable";
  const online = ok && !down;
  return (
    <span className="flex shrink-0 items-center gap-1.5 rounded-full border border-line-strong bg-panel px-2.5 py-1 font-mono text-[11px] text-dim">
      <span
        className={`h-1.5 w-1.5 rounded-full ${
          ok === null || waiting ? "animate-pulse bg-faint" : asleep ? "bg-faint" : online ? "bg-[#3f9a3a]" : "bg-rec"
        }`}
        aria-hidden="true"
      />
      {waiting ??
        (asleep ? t.engineAsleep : ok === null ? t.engineChecking : online ? t.engineOnline : t.engineOffline)}
    </span>
  );
}

function TopBar({ user }: { user: EngineUser | null }) {
  const t = editor[useLocale()];
  return (
    // Шапка экранов загрузки и обработки — на бумаге: логотип наклейкой, как на главной и в профиле
    <header className="flex h-16 items-center justify-between px-5">
      <Link href="/" aria-label={t.home} className="logo-hover flex items-center gap-2 text-dim transition-colors hover:text-fg">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        <Sticker className="h-8 transition-transform hover:-rotate-2" />
      </Link>
      <div className="flex items-center gap-3">
        {user && (
          <PlanBadge plan={user.plan} anon={user.anon} className="hidden sm:inline-flex" />
        )}
        <LangSwitch compact className="sm:hidden" />
        <div className="hidden sm:block">
          <LangSwitch />
        </div>
        <UserMenu compact />
      </div>
    </header>
  );
}
