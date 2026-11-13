"use client";

import { type CSSProperties, Fragment, type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Play } from "lucide-react";
import type { Panel, Phrase } from "@/lib/engine";
import { wordState } from "@/lib/captions";
import {
  CINEMA_FILTER,
  type StockClip,
  brollOpacity,
  brollSrc,
  calloutCenter,
  calloutFrame,
  freezeZoom,
  goldWord,
  stockTheme,
} from "@/lib/cinema";
import { useLocale } from "@/i18n/client";
import inspector from "@/i18n/dict/inspector";

/**
 * Превью строится в «координатах» кадра, где короткая сторона — 340 (у 9:16 это 340×604), и масштабируется
 * под контейнер. У всех форматов короткая сторона 1080, поэтому K одинаковый и размер текста совпадает с движком.
 */
export const PREVIEW_W = 340;
/** Свой масштаб у стилей «Кино» — как size в STYLES движка */
const STYLE_SCALE: Record<string, number> = { cinema: 1.12, quote: 1.25 };
const K = PREVIEW_W / 1080; // пиксели видео → пиксели превью
/** Ширина превью в его координатах для кадра canvas (для расчёта масштаба в редакторе) */
export const previewWidth = (canvas: { w: number; h: number }) => canvas.w * K;

/** Видео так, чтобы в контейнер попало окно исходника p (доли кадра) — как crop в движке. */
function panelStyle(p: Panel): CSSProperties {
  return {
    position: "absolute",
    maxWidth: "none",
    objectFit: "fill",
    width: `${100 / p.w}%`,
    height: `${100 / p.h}%`,
    left: `${(-p.x / p.w) * 100}%`,
    top: `${(-p.y / p.h) * 100}%`,
  };
}

/** Куда поставить хук (px кадра высотой canvasH), чтобы он не закрыл лицо. Та же формула — hook_top в captions_render.py. */
function hookTop(blockH: number, faceY: number | null, captionY: number, canvasH: number) {
  const TOP = Math.round(canvasH * 0.13);
  const MIN_TOP = Math.round(canvasH * 0.0625);
  if (faceY == null) return TOP;
  const f0 = (faceY - 0.12) * canvasH;
  const f1 = (faceY + 0.12) * canvasH;
  if (TOP + blockH <= f0 || TOP >= f1) return TOP;
  const above = f0 - 36 - blockH;
  if (above >= MIN_TOP) return above;
  const below = f1 + 36;
  if (below + blockH <= (captionY / 100) * canvasH - 170) return below;
  return TOP;
}

export default function Preview({
  videoRef,
  videoUrl,
  playing,
  onToggle,
  onPlaying,
  onLoaded,
  onTime,
  phrase,
  activeWord,
  zoom,
  focus,
  style,
  vars,
  size,
  captionY,
  objectPosition,
  hook,
  hookOpacity = 1,
  progress,
  emoji,
  scale,
  frame,
  faceY,
  split = null,
  seam = 0.5,
  hookAt = null,
  canvas = { w: 1080, h: 1920 },
  watermark = true,
  look = null,
  bw = false,
  callout = null,
  brolls = [],
  brollStock = {},
  broll = null,
  freeze = null,
  rate = 1,
  endcard = null,
  flash = 0,
  fade = 0,
  children,
}: {
  videoRef: RefObject<HTMLVideoElement | null>;
  videoUrl: string;
  playing: boolean;
  onToggle: () => void;
  onPlaying: (p: boolean) => void;
  onLoaded: () => void;
  onTime: (t: number) => void;
  phrase: Phrase | undefined;
  activeWord: number;
  zoom: number;
  focus: string;
  style: string;
  vars: CSSProperties;
  size: number;
  captionY: number;
  objectPosition: string;
  hook: string | null;
  /** Хук уходит плавно — как fade в render.py */
  hookOpacity?: number;
  progress: number | null;
  emoji: boolean;
  scale: number;
  /** Размер картинки в кадре 9:16 (доли): 1×1 — заполнить, меньше — вокруг размытый фон */
  frame: { w: number; h: number };
  /** Центр лица в готовом кадре (0..1) — хук обходит лицо */
  faceY: number | null;
  /** «Экран пополам»: окна исходника для двух половин (в горизонтальном кадре — левая и правая) */
  split?: [Panel, Panel] | null;
  /** Стык окон друг над другом (доля высоты): «пополам» — 0.5, «вебка + игра» — под вебкой (STREAM_TOP) */
  seam?: number;
  /** Где хук (px кадра) — задано явно («вебка + игра»: на игре под стыком); null — там, где он не закроет лицо */
  hookAt?: number | null;
  /** Размер готового кадра в пикселях: 1080×1920, 1920×1080 или 1080×1080 */
  canvas?: { w: number; h: number };
  /** Во Free водяной знак есть в итоговом видео — показываем и в превью */
  watermark?: boolean;
  /** Стиль монтажа «Кино»: цвет и виньетка, хук крупным капсом с золотом (src/lib/cinema.ts) */
  look?: "cinema" | null;
  /** «Кино»: сейчас чёрно-белая цитата */
  bw?: boolean;
  /** «Кино»: крупная сумма на экране; t — сколько секунд она уже на экране (кадр «выскакивания» — по нему) */
  callout?: { label: string; t: number } | null;
  /** «Кино»: темы вставок B-roll этого клипа — их ролики грузятся заранее, чтобы вставка не мигала чёрным */
  brolls?: string[];
  /** «Кино»: настоящие видео для вставок (тема без языка → ролик со стока); темы, которых нет, — рисованные */
  brollStock?: Record<string, StockClip>;
  /** «Кино»: вставка на экране; t — сколько секунд она уже идёт (время клипа) */
  broll?: { theme: string; t: number } | null;
  /** «Кино»: стоп-кадр на цитате; t — сколько он уже стоит из len (наезд — по нему) */
  freeze?: { t: number; len: number } | null;
  /** Скорость ролика — с ней идёт и вставка */
  rate?: number;
  /** «Кино»: титр-концовка; t — сколько секунд он уже на экране (въезд строк — по нему) */
  endcard?: { text: string; t: number } | null;
  /** «Кино»: яркость вспышки-перехода сейчас, 0..1 */
  flash?: number;
  /** «Кино»: затемнение в начале и в конце клипа, 0..1 */
  fade?: number;
  /** Поверх всего кадра (вспышка «Холодного начала») */
  children?: ReactNode;
}) {
  const t = inspector[useLocale()].preview;
  const bgRef = useRef<HTMLVideoElement>(null);
  // Стоп-кадр: кадр видео на момент, когда он начался, — на холсте поверх видео, с тем же кадрированием и наездом
  const freezeRef = useRef<HTMLCanvasElement>(null);
  const freezeOn = Boolean(freeze);
  useEffect(() => {
    const c = freezeRef.current;
    const v = videoRef.current;
    if (!freezeOn || !c || !v || !v.videoWidth) return;
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext("2d")?.drawImage(v, 0, 0);
  }, [freezeOn, videoRef]);
  // Высота плашки хука в пикселях кадра — от неё зависит, влезет ли хук над головой
  const hookRef = useRef<HTMLParagraphElement>(null);
  const [hookH, setHookH] = useState(0);
  const hasHook = Boolean(hook);
  const cinema = look === "cinema";
  // «Кино»: у хука key={hook} — новый текст монтирует новый <p>, и следить надо уже за ним
  const hookKey = cinema ? hook : null;
  useEffect(() => {
    const el = hookRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      // «Кино»: блок строк 104 px × 1.02 — его высота и есть высота хука, как в движке
      if (cinema) return setHookH(el.offsetHeight / K);
      // Считаем строки и берём высоту плашки как в движке: строка 66×1.18 + 6, поля 26
      const lines = Math.max(1, Math.round(el.offsetHeight / K / (66 * (1.18 + 32 / 66))));
      setHookH(lines * (66 * 1.18 + 6) - 6 + 26);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [hasHook, cinema, hookKey]);
  // «Кино»: цвет как у движка (только видео — титры поверх остаются чистыми), цитата — чёрно-белая
  const grade: CSSProperties | undefined = cinema ? { filter: CINEMA_FILTER + (bw ? " grayscale(1)" : "") } : undefined;
  const blur = frame.w < 0.999 || frame.h < 0.999;
  const side = canvas.w > canvas.h; // «пополам» рядом, а не друг над другом
  // Ширина строки субтитров и хука — как caption_max_w / hook_wrap_w в движке
  const capW = Math.min(canvas.w - 120, Math.round(Math.min(canvas.w, canvas.h) * 1.25));
  const hookW = Math.min(canvas.w - 300, 1300);
  // Хук: место задано («вебка + игра») или обходит лицо (hook_top в движке). «Кино»: затемнение под хуком —
  // при заданном месте начинается чуть выше хука, вебку не трогает (как render_hook_cinema_frames)
  const hookY = hookAt ?? hookTop(hookH, faceY, captionY, canvas.h);
  const bandTop = hookAt != null ? Math.max(hookAt - 104 * 0.6, 0) : 0;

  // Размытый фон — вторая копия видео, идёт синхронно с основной
  useEffect(() => {
    const bg = bgRef.current;
    const v = videoRef.current;
    if (!bg || !v) return;
    if (playing) bg.play().catch(() => {});
    else bg.pause();
    const sync = () => {
      if (Math.abs(bg.currentTime - v.currentTime) > 0.25) bg.currentTime = v.currentTime;
    };
    sync();
    const id = setInterval(sync, 400);
    v.addEventListener("seeked", sync);
    return () => {
      clearInterval(id);
      v.removeEventListener("seeked", sync);
    };
  }, [playing, blur, split, videoRef]);

  return (
    <div className="studio-frame relative h-full w-full overflow-hidden rounded-lg bg-black ring-1 ring-line">
      {split ? (
        // Вторая половина (нижняя или правая) — вторая копия видео, идёт синхронно с основной
        <div
          className={`absolute overflow-hidden ${side ? "inset-y-0 right-0 w-1/2" : "inset-x-0 bottom-0"}`}
          style={side ? grade : { ...grade, height: `${(1 - seam) * 100}%` }}
        >
          <video ref={bgRef} src={videoUrl} muted playsInline aria-hidden="true" className="pointer-events-none" style={panelStyle(split[1])} />
        </div>
      ) : blur && (
        <video
          ref={bgRef}
          src={videoUrl}
          muted
          playsInline
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover blur-2xl brightness-[0.88] saturate-[1.15]"
          // «Кино» красит весь кадр, и размытый фон тоже (inline filter заменяет классы — повторяем их в начале)
          style={cinema ? { filter: `blur(40px) brightness(0.88) saturate(1.15) ${grade?.filter}` } : undefined}
        />
      )}
      <div
        className="absolute overflow-hidden"
        style={{
          ...(split
            ? { left: 0, top: 0, width: side ? "50%" : "100%", height: side ? "100%" : `${seam * 100}%` }
            : { left: "50%", top: "50%", transform: "translate(-50%, -50%)", width: `${frame.w * 100}%`, height: `${frame.h * 100}%` }),
          ...grade,
        }}
      >
        <video
          ref={videoRef}
          src={videoUrl}
          playsInline
          onClick={onToggle}
          onPlay={() => onPlaying(true)}
          onPause={() => onPlaying(false)}
          onLoadedMetadata={onLoaded}
          onTimeUpdate={(e) => onTime(e.currentTarget.currentTime)}
          className="h-full w-full cursor-pointer object-cover will-change-transform"
          style={split ? panelStyle(split[0]) : { objectPosition, transform: `scale(${zoom})`, transformOrigin: focus }}
        />
        {!split && (
          <canvas
            ref={freezeRef}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full object-cover"
            style={{
              display: freeze ? "block" : "none",
              objectPosition,
              transform: `scale(${zoom * (freeze ? freezeZoom(freeze.t, freeze.len) : 1)})`,
              transformOrigin: focus,
            }}
          />
        )}
      </div>
      {split && (
        <div
          className={`absolute bg-black/85 ${side ? "inset-y-0 left-1/2 w-[3px] -translate-x-1/2" : "inset-x-0 h-[3px] -translate-y-1/2"}`}
          style={side ? undefined : { top: `${seam * 100}%` }}
          aria-hidden="true"
        />
      )}

      {cinema && <div className="cin-vignette" aria-hidden="true" />}

      {/* «Кино»: вставки B-roll — поверх видео (в своей палитре, без цвета клипа), под титрами */}
      {cinema &&
        brolls.map((th) => (
          <BrollLayer
            key={th + (brollStock[stockTheme(th)]?.id ?? "")}
            theme={th}
            stock={brollStock[stockTheme(th)] ?? null}
            t={broll?.theme === th ? broll.t : null}
            playing={playing}
            rate={rate}
            canvas={canvas}
          />
        ))}

      {/* Все оверлеи — в масштабе движка */}
      <div
        className="pointer-events-none absolute left-0 top-0 origin-top-left"
        style={{ width: canvas.w * K, height: canvas.h * K, transform: `scale(${scale})` }}
      >
        {hook && cinema && (
          <>
            {/* Затемнение сверху под хуком — как полоса band в render_hook_cinema_frames */}
            <div
              className="cin-hook-band"
              style={{ top: bandTop * K, height: (hookY + hookH + 104 * 2.4 - bandTop) * K, opacity: hookOpacity }}
            />
            <p
              ref={hookRef}
              key={hook}
              className="cin-hook cin-hook-in"
              style={{ width: hookW * K, top: hookY * K, fontSize: 104 * K, opacity: hookOpacity }}
            >
              {hook
                .split(/\s+/)
                .filter(Boolean)
                .map((w, i, all) => (
                  <Fragment key={i}>
                    {i > 0 && " "}
                    <span className={goldWord(w, i, all.length) ? "cin-gold" : undefined}>{w}</span>
                  </Fragment>
                ))}
            </p>
          </>
        )}
        {hook && !cinema && (
          <p
            ref={hookRef}
            className="absolute left-1/2 -translate-x-1/2 text-center font-extrabold text-[#0c0c0c]"
            style={{
              width: hookW * K,
              top: hookY * K,
              fontSize: 66 * K,
              lineHeight: 1.18 + 32 / 66,
              opacity: hookOpacity,
            }}
          >
            {/* Каждая строка — своя белая плашка, как в движке */}
            <span
              className="rounded-[6px] bg-white [box-decoration-break:clone] [-webkit-box-decoration-break:clone]"
              style={{ padding: `${13 * K}px ${38 * K}px` }}
            >
              {hook}
            </span>
          </p>
        )}

        {phrase && (
          <div
            className={`cap cap-${style} absolute -translate-y-1/2`}
            style={{
              ...vars,
              top: `${captionY}%`,
              left: ((canvas.w - capW) / 2) * K,
              right: ((canvas.w - capW) / 2) * K,
              // свой масштаб стиля (size в STYLES движка): inline-размер перебил бы em из CSS
              fontSize: size * (STYLE_SCALE[style] ?? 1),
            }}
          >
            {emoji && phrase.emoji && (
              <span className="absolute bottom-full left-1/2 mb-[0.35em] -translate-x-1/2 text-[1.15em] leading-none">
                {phrase.emoji}
              </span>
            )}
            {phrase.words.map((w, i) => (
              <span key={i} className={wordState(i, activeWord)}>
                {w.text.replace(/[,.;:…]+$/, "")}
              </span>
            ))}
          </div>
        )}

        {callout && (
          <div
            className="cin-callout"
            // В «пополам» лица в середине нет — сумма по центру кадра, как у движка (face_c = None)
            style={{ top: calloutCenter(split ? null : faceY, captionY) * canvas.h * K, fontSize: 190 * K }}
            aria-hidden="true"
          >
            <span
              style={{
                transform: `scale(${calloutFrame(callout.t).scale})`,
                opacity: calloutFrame(callout.t).opacity,
              }}
            >
              {callout.label}
            </span>
          </div>
        )}

        {flash > 0.002 && (
          <div className="absolute inset-0 bg-[#FFE2B0]" style={{ opacity: flash }} aria-hidden="true" />
        )}

        {progress !== null && (
          <div className="absolute inset-x-0 bottom-0 bg-transparent" style={{ height: 14 * K }}>
            <div className="h-full bg-[#ffd60a]/95" style={{ width: `${Math.min(progress, 1) * 100}%` }} />
          </div>
        )}
      </div>

      {/* «Кино»: из темноты в начале и в темноту в конце — под водяным знаком, как в движке */}
      {fade > 0 && <div className="pointer-events-none absolute inset-0 bg-black" style={{ opacity: fade }} aria-hidden="true" />}

      {/* «Кино»: титр-концовка — поверх затемнения: видео уходит в темноту, главная мысль остаётся (как в движке) */}
      {endcard && <Endcard key={endcard.text} text={endcard.text} t={endcard.t} canvas={canvas} scale={scale} />}

      {/* Водяной знак — поверх всего, и вспышки тизера тоже (как в итоговом видео) */}
      {watermark && <Watermark canvas={canvas} />}

      {!playing && (
        <button
          onClick={onToggle}
          aria-label={t.play}
          className="absolute left-1/2 top-1/2 flex h-14 w-14 -translate-x-1/2 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-black/55 backdrop-blur transition-colors hover:bg-black/70"
        >
          <Play className="ml-0.5 h-6 w-6 fill-white text-white" aria-hidden="true" />
        </button>
      )}
      {children}
    </div>
  );
}

/**
 * Титр-концовка «Кино» — как render_endcard_frames в движке: кадр темнеет (плотнее к центру), строки крупного
 * узкого капса въезжают снизу по очереди, последнее слово и числа — золотом. Ширина строки — кадр без 100 px с боков
 */
function Endcard({ text, t, canvas, scale }: { text: string; t: number; canvas: { w: number; h: number }; scale: number }) {
  const words = text.toUpperCase().split(/\s+/).filter(Boolean);
  // Строки переносит сам браузер: та же ширина (кадр без 100 px с боков) и тот же шрифт, что меряет движок.
  // Больше четырёх строк — шрифт меньше на 8 px, как endcard_lines в движке (новый текст — новый компонент: key)
  const [px, setPx] = useState(124);
  const box = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const lines = Math.round(el.offsetHeight / (px * K * 1.02));
    if (lines > 4 && px > 80) setPx(px - 8);
  }, [px]);
  const e = 1 - (1 - Math.min(Math.max(t / 0.4, 0), 1)) ** 3;
  return (
    <div className="pointer-events-none absolute inset-0" aria-hidden="true">
      <div
        className="absolute inset-0"
        style={{
          opacity: Math.min(1, t / 0.35),
          background: "linear-gradient(180deg, rgba(0,0,0,.24) 0%, rgba(0,0,0,.82) 45%, rgba(0,0,0,.3) 95%)",
        }}
      />
      <div
        className="absolute left-0 top-0 origin-top-left"
        style={{ width: canvas.w * K, height: canvas.h * K, transform: `scale(${scale})` }}
      >
        <p
          ref={box}
          className="cin-hook text-center"
          // .cin-hook ставит блок серединой по горизонтали; здесь — ещё и по вертикали
          style={{
            top: canvas.h * 0.45 * K,
            width: (canvas.w - 200) * K,
            fontSize: px * K,
            lineHeight: 1.02,
            translate: "-50% -50%",
            opacity: e,
            transform: `translateY(${(1 - e) * 40 * K}px)`,
          }}
        >
          {words.map((w, i) => (
            <Fragment key={i}>
              {i > 0 && " "}
              <span className={goldWord(w, i, words.length) ? "cin-gold" : undefined}>{w}</span>
            </Fragment>
          ))}
        </p>
      </div>
    </div>
  );
}

/**
 * Вставка B-roll: ролик темы во весь кадр, идёт со временем клипа (на паузе — тот же кадр, что в видео).
 * Как broll_filters в движке: вертикаль — во весь кадр, квадрат — середина по высоте, горизонталь — целиком
 * по высоте и размытая копия по бокам. t = null — вставки сейчас нет: ролик ждёт на первом кадре, невидимый
 */
function BrollLayer({
  theme,
  stock,
  t,
  playing,
  rate,
  canvas,
}: {
  theme: string;
  /** Настоящее видео (Pexels, Pixabay): во весь кадр с обрезкой, цвет «Кино»; движок пропускает первые 0.4 с — и мы */
  stock: StockClip | null;
  t: number | null;
  playing: boolean;
  rate: number;
  canvas: { w: number; h: number };
}) {
  const fg = useRef<HTMLVideoElement>(null);
  const bg = useRef<HTMLVideoElement>(null);
  const side = canvas.w > canvas.h;
  useEffect(() => {
    for (const v of [fg.current, bg.current]) {
      if (!v) continue;
      v.playbackRate = rate;
      const want = (t ?? 0) + (stock ? 0.4 : 0);
      if (Math.abs(v.currentTime - want) > 0.15) v.currentTime = want;
      if (t != null && playing) {
        if (v.paused) v.play().catch(() => {});
      } else if (!v.paused) v.pause();
    }
  });
  const src = stock ? (stock.preview ?? stock.url) : brollSrc(theme);
  return (
    <div className="pointer-events-none absolute inset-0" style={{ opacity: t == null ? 0 : brollOpacity(t) }} aria-hidden="true">
      {side && !stock && (
        <video
          ref={bg}
          src={src}
          muted
          playsInline
          preload="auto"
          className="absolute inset-0 h-full w-full scale-110 object-cover blur-2xl brightness-[0.88]"
        />
      )}
      <video
        ref={fg}
        src={src}
        muted
        playsInline
        preload="auto"
        className={`absolute inset-0 h-full w-full ${side && !stock ? "object-contain" : "object-cover"}`}
        style={stock ? { filter: CINEMA_FILTER } : canvas.w === canvas.h ? { objectPosition: "50% 53%" } : undefined}
      />
      {/* Откуда ролик — только в редакторе (в готовом видео подписи нет: лицензии Pexels и Pixabay её не требуют) */}
      {stock && t != null && (
        <span className="absolute bottom-2 left-2 rounded bg-black/55 px-1.5 py-0.5 font-mono text-[9px] text-white/80">
          {stock.user ? `${stock.user} · ` : ""}
          {stock.source === "pixabay" ? "Pixabay" : "Pexels"}
        </span>
      )}
    </div>
  );
}

/*
 * Водяной знак — как в движке (wm_geometry в render.py): маленькая наклейка clipzy в левом верхнем углу, всё время на
 * месте. Картинка 375×109 (обрезана по краю наклейки); ширина — 150 при ширине кадра 1080 (вертикаль, квадрат) или
 * 200 при 1920 (горизонталь); отступ слева и сверху — 40 и 140 (вертикаль) или 40 и 36
 */
const WM = { src: "/brand/wm_mark.png", w: 375, h: 109 };
const WM_WIDTH = { v: 150, h: 200 } as const;
const WM_MARGIN = { v: [40, 140], h: [40, 36] } as const;

function Watermark({ canvas }: { canvas: { w: number; h: number } }) {
  const kind = canvas.h > canvas.w ? "v" : "h";
  const s = canvas.w / (canvas.w > canvas.h ? 1920 : 1080);
  const w = Math.round((WM_WIDTH[kind] * s) / 2) * 2;
  const h = Math.round((w * WM.h) / WM.w / 2) * 2;
  const [mx, my] = WM_MARGIN[kind];
  const box: CSSProperties = {
    left: `${(Math.round(mx * s) / canvas.w) * 100}%`,
    top: `${(Math.round(my * s) / canvas.h) * 100}%`,
    width: `${(w / canvas.w) * 100}%`,
    height: `${(h / canvas.h) * 100}%`,
  };
  return (
    // eslint-disable-next-line @next/next/no-img-element -- крошечная картинка поверх видео, оптимизировать нечего
    <img
      src={WM.src}
      alt=""
      aria-hidden="true"
      draggable={false}
      className="pointer-events-none absolute z-[6] max-w-none select-none"
      style={box}
    />
  );
}
