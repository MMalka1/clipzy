"use client";

import Link from "next/link";
import { useRef, useState, type CSSProperties } from "react";
import { Clapperboard, LoaderCircle, Music, Sparkles, Upload } from "lucide-react";
import ColorSwatches from "@/components/ColorSwatches";
import PlanBadge, { isPaidPlan } from "@/components/PlanBadge";
import { ACCENTS, CAPTION_STYLES, type CaptionStyleId, TEXT_COLORS, formatTime } from "@/lib/captions";
import { CINEMA_MUSIC, CINEMA_STYLE } from "@/lib/cinema";
import { ASPECTS, type Aspect, type HookIdea, type Layout, MUSIC_TRACKS, STREAM_TOP, uploadMusic } from "@/lib/engine";
import type { SfxStyle } from "@/lib/sfx";
import { useLocale } from "@/i18n/client";
import av from "@/i18n/dict/av";
import captions, { localizeColors } from "@/i18n/dict/captions";
import inspector from "@/i18n/dict/inspector";
import { VoiceVolume } from "./MontagePanel";

export type Settings = {
  style: CaptionStyleId;
  accent: string | null;
  textColor: string | null;
  size: number;
  captionY: number;
  autoCrop: boolean;
  cropX: number;
  /** 1 — заполнить 9:16, 0 — весь кадр целиком на размытом фоне */
  frameScale: number;
  /** split — «экран пополам»: двое участников сверху и снизу (в 16:9 — рядом); stream — вебка сверху, игра снизу */
  layout: Layout;
  /** Формат готового видео: 9:16 (Reels/Shorts/TikTok), 1:1 (лента), 16:9 (YouTube) */
  aspect: Aspect;
  hookOn: boolean;
  removePauses: boolean;
  zoom: boolean;
  progressBar: boolean;
  emoji: boolean;
  removeFillers: boolean;
  /** Звуковые эффекты — только на событиях в кадре: off | clean (аккуратно) | punchy (динамично) */
  sfx: SfxStyle;
  /** Мемные звуки: касса, «неверно», блеск… — на подходящем эмодзи или в паузе */
  sfxMeme: boolean;
  /** Громкость эффектов 0–100 (70 — как задумано стилем) */
  sfxVolume: number;
  /** Громкость звука самого видео 0–100 (0 — без звука: остаются музыка и эффекты) */
  voiceVolume: number;
  /** «Чистый звук»: движок убирает гул и шум и выравнивает громкость звука исходника (до музыки и эффектов) */
  cleanAudio: boolean;
  /** Скорость готового клипа 1–1.5: голос без «мультяшности», всё остальное в такт */
  speed: number;
  /** Водяной знак по желанию на платном тарифе (во Free он всегда) */
  badge: boolean;
  music: string | null;
  musicName: string | null;
  musicVolume: number;
  /** Стиль монтажа «Кино»: тёмный цвет, хук въезжает, крупные суммы, чёрно-белая цитата, затемнение (src/lib/cinema.ts) */
  look?: "cinema" | null;
};

export const DEFAULT_SETTINGS: Settings = {
  style: "beat",
  accent: null,
  textColor: null,
  size: 24,
  captionY: 68,
  autoCrop: true,
  cropX: 50,
  frameScale: 1,
  layout: "single",
  aspect: "9:16",
  hookOn: true,
  removePauses: true,
  zoom: true,
  progressBar: true,
  emoji: false,
  removeFillers: true,
  sfx: "clean",
  sfxMeme: false,
  sfxVolume: 70,
  voiceVolume: 100,
  cleanAudio: false,
  speed: 1,
  badge: false, // в подписке водяного знака нет; добавить — кнопкой в «Водяном знаке»
  music: null,
  musicName: null,
  musicVolume: 35,
  look: null,
};

export type LangOption = { id: string; label: string };

/**
 * «Кино» одной кнопкой: тёмный киношный цвет, титры узким капсом с золотом, хук, крупные суммы, чёрно-белая цитата,
 * затемнение и своя музыка. Включение ставит сразу и титры, и музыку (если своей ещё нет); выключение снимает только
 * сам стиль монтажа — выбранные титры и музыка остаются, их можно поменять как обычно
 */
function CinemaPreset({ s, set }: { s: Settings; set: (patch: Partial<Settings>) => void }) {
  const t = inspector[useLocale()].cinema;
  const on = s.look === "cinema";
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={() =>
        set(
          on
            ? { look: null }
            : {
                look: "cinema",
                style: CINEMA_STYLE,
                accent: null,
                hookOn: true,
                zoom: true,
                sfxMeme: false,
                progressBar: false,
                ...(s.music ? {} : { music: CINEMA_MUSIC, musicName: null, musicVolume: Math.max(s.musicVolume, 40) }),
              },
        )
      }
      className={`cin-ticket ${on ? "is-on" : ""}`}
    >
      {/* Билет в кино (app-night.css): корешок с хлопушкой и местом «ряд 9 · место 16» (9:16), включили — пробит компостером */}
      <span className="cin-ticket-stub" aria-hidden="true">
        <Clapperboard className="h-[18px] w-[18px]" strokeWidth={2.2} />
        <span className="cin-ticket-seat">{t.seat}</span>
        <svg viewBox="0 0 16 18" className="cin-ticket-punch" fill="none">
          <path d="M2.2 1.6 L14.6 9 L2.2 16.4 Z" fill="#050505" stroke="#050505" strokeWidth={1.6} strokeLinejoin="round" />
          <path d="M2.6 2.6 L13.4 9" stroke="rgba(0,0,0,0.55)" strokeWidth={1.4} strokeLinecap="round" />
        </svg>
      </span>
      <span className="cin-ticket-body">
        <span className="flex items-center justify-between gap-2">
          <span className="cin-ticket-kicker" aria-hidden="true">
            {t.ticket}
          </span>
          {!on && <span className="cin-ticket-new">{t.new}</span>}
        </span>
        <span className="mt-1.5 flex items-center justify-between gap-2">
          <span className="font-[family-name:var(--font-oswald)] text-[24px] font-bold uppercase leading-none tracking-wide">
            {t.title}
          </span>
          <span className="cin-ticket-btn">{on ? `✓ ${t.on}` : t.off}</span>
        </span>
        <span className="cin-ticket-text mt-2 block text-[12px] leading-snug">{t.text}</span>
      </span>
    </button>
  );
}

/** Скорости клипа на выбор — в пределах, которые принимает движок (1–1.5) */
export const SPEEDS = [1, 1.1, 1.2, 1.25, 1.3, 1.5] as const;

/** «1,25×» по-русски, «1.25×» по-английски */
export const speedLabel = (v: number, locale: string) =>
  `${v.toLocaleString(locale === "ru" ? "ru-RU" : "en-US", { maximumFractionDigits: 2 })}×`;

export default function Inspector({
  s,
  set,
  vars,
  hook,
  onHook,
  hasFace,
  speakers = 0,
  facecam = false,
  speakerMode = false,
  sourceAspect = 16 / 9,
  langs,
  lang,
  onLang,
  translating,
  langError,
  plan,
  clipLength = 0,
  hookIdeas = null,
  onHookIdeas,
  hookIdeasBusy = false,
  hookIdeasError = "",
}: {
  s: Settings;
  set: (patch: Partial<Settings>) => void;
  vars: CSSProperties;
  hook: string;
  onHook: (v: string) => void;
  hasFace: boolean;
  /** Сколько постоянных участников нашёл движок */
  speakers?: number;
  /** Стрим, и движок нашёл на нём вебку: можно «вебка сверху, игра снизу» */
  facecam?: boolean;
  /** Пропорция исходника (ширина/высота): вертикальное видео в горизонтальном кадре лучше показать целиком */
  sourceAspect?: number;
  /** Камера режет на того, кто говорит */
  speakerMode?: boolean;
  langs: LangOption[];
  lang: string;
  onLang: (id: string) => void;
  translating: boolean;
  langError: string;
  /** План пользователя; у гостя — undefined */
  plan?: string;
  /** Длина текущего клипа в готовом видео при обычной скорости (с): в «Темпе» видно, сколько станет */
  clipLength?: number;
  /** Три хука на выбор (вопрос, факт, провокация); null — ещё нет */
  hookIdeas?: HookIdea[] | null;
  /** Придумать варианты (ещё раз); нет — варианты не показываем (открыто всё видео или перевод) */
  onHookIdeas?: () => void;
  hookIdeasBusy?: boolean;
  hookIdeasError?: string;
}) {
  const locale = useLocale();
  const t = inspector[locale];
  const c = captions[locale];
  const a = av[locale];
  return (
    <>
      {langs.length > 1 && (
        <Panel title={t.lang.title}>
          <div role="radiogroup" aria-label={t.lang.title} className="grid grid-cols-2 rounded-md border border-line-strong p-0.5">
            {langs.map((l) => (
              <button
                key={l.id}
                role="radio"
                aria-checked={lang === l.id}
                disabled={translating}
                onClick={() => onLang(l.id)}
                className={`flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded text-[13px] transition-colors disabled:cursor-wait ${
                  lang === l.id ? "bg-fg text-ink" : "text-dim hover:text-fg"
                }`}
              >
                {translating && lang !== l.id && l.id !== "orig" ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : null}
                {l.label}
              </button>
            ))}
          </div>
          {langError && <p className="mt-2 text-xs text-rec">{langError}</p>}
          <p className="mt-2 text-xs leading-relaxed text-faint">
            {lang === "orig" ? t.lang.orig : t.lang.translated}
          </p>
        </Panel>
      )}
      <div className="border-b border-line px-4 py-5">
        <CinemaPreset s={s} set={set} />
      </div>

      <Panel title={t.style}>
        <div className="grid grid-cols-3 gap-1.5">
          {CAPTION_STYLES.map((st) => {
            const on = st.id === s.style;
            return (
              <button
                key={st.id}
                onClick={() => set({ style: st.id })}
                aria-pressed={on}
                className={`frame-bg flex h-[60px] cursor-pointer flex-col items-center justify-center gap-1 overflow-hidden rounded-md border transition-colors ${
                  on ? "border-signal" : "border-line hover:border-line-strong"
                }`}
              >
                <span className={`cap cap-${st.id} text-[11px]`} style={vars}>
                  <span className="cap-w past">{t.sample[0]}</span>
                  <span className="cap-w on">{t.sample[1]}</span>
                </span>
                <span className={`text-[10px] ${on ? "text-fg" : "text-dim"}`}>{c.styles[st.id] ?? st.name}</span>
              </button>
            );
          })}
        </div>
      </Panel>

      <Panel title={t.color.title}>
        <p className="mb-2.5 text-[13px] text-dim">{t.color.accent}</p>
        <ColorSwatches label={t.color.accentLabel} options={localizeColors(ACCENTS, c.accents)} value={s.accent} onChange={(v) => set({ accent: v })} size="sm" />
        <p className="mb-2.5 mt-4 text-[13px] text-dim">{t.color.text}</p>
        <ColorSwatches
          label={t.color.textLabel}
          options={localizeColors(TEXT_COLORS, c.textColors)}
          value={s.textColor}
          onChange={(v) => set({ textColor: v })}
          size="sm"
        />
      </Panel>

      <Panel title={t.text.title}>
        <Slider label={t.text.size} value={s.size} min={14} max={40} unit="px" onChange={(v) => set({ size: v })} />
        <Slider label={t.text.position} value={s.captionY} min={15} max={88} unit="%" onChange={(v) => set({ captionY: v })} />
      </Panel>

      <Panel title={t.frame.title}>
        <div role="radiogroup" aria-label={t.frame.format} className="mb-1.5 grid grid-cols-3 rounded-md border border-line-strong p-0.5">
          {ASPECTS.map((a) => (
            <button
              key={a}
              role="radio"
              aria-checked={s.aspect === a}
              onClick={() => set(formatPatch(s, a, sourceAspect))}
              className={`flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded text-[13px] transition-colors ${
                s.aspect === a ? "bg-fg text-ink" : "text-dim hover:text-fg"
              }`}
            >
              <AspectIcon aspect={a} />
              {t.frame.formats[a]}
            </button>
          ))}
        </div>
        <p className="mb-3.5 text-xs text-faint">{t.frame.formatHints[s.aspect]}</p>
        {(speakers >= 2 || facecam) && (
          <div role="radiogroup" aria-label={t.frame.layout} className="mb-3 grid grid-cols-2 rounded-md border border-line-strong p-0.5">
            {(
              [
                ["single", t.frame.single],
                facecam ? ["stream", t.frame.stream] : ["split", t.frame.split],
              ] as [Layout, string][]
            ).map(([v, label]) => (
              <button
                key={v}
                role="radio"
                aria-checked={s.layout === v}
                // Пополам друг над другом субтитры встают на стык окон, рядом (16:9) — вниз.
                // «Вебка + игра» — только вертикаль, субтитры на стыке вебки и игры
                onClick={() =>
                  set(
                    v === "split"
                      ? { layout: v, captionY: s.aspect === "16:9" ? CAPTION_Y["16:9"] : 50 }
                      : v === "stream"
                        ? { layout: v, aspect: "9:16", captionY: STREAM_CAPTION_Y, frameScale: 1 }
                        : { layout: v, captionY: isSeamY(s.captionY) ? CAPTION_Y[s.aspect] : s.captionY },
                  )
                }
                className={`h-8 cursor-pointer rounded text-[13px] transition-colors ${
                  s.layout === v ? "bg-fg text-ink" : "text-dim hover:text-fg"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        {s.layout === "stream" && facecam ? (
          <p className="text-xs leading-relaxed text-faint">{t.frame.streamHint}</p>
        ) : s.layout === "split" && speakers >= 2 ? (
          <p className="text-xs leading-relaxed text-faint">
            {s.aspect === "16:9" ? t.frame.splitHintSide : t.frame.splitHint}
          </p>
        ) : (
          <>
        {facecam && s.aspect !== "9:16" && <p className="mb-3 text-xs leading-relaxed text-faint">{t.frame.streamVertical}</p>}
        <div role="radiogroup" aria-label={t.frame.scale} className="mb-3 grid grid-cols-2 rounded-md border border-line-strong p-0.5">
          {(
            [
              [1, t.frame.fill],
              [0, t.frame.fit],
            ] as const
          ).map(([v, label]) => (
            <button
              key={v}
              role="radio"
              aria-checked={s.frameScale === v}
              // «Целиком»: картинка по центру — субтитры уводим ниже, на размытый фон
              onClick={() => set(v === 0 && s.captionY < 74 ? { frameScale: v, captionY: 76 } : { frameScale: v })}
              className={`h-8 cursor-pointer rounded text-[13px] transition-colors ${
                s.frameScale === v ? "bg-fg text-ink" : "text-dim hover:text-fg"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <Slider
          label={t.frame.showMore}
          value={Math.round((1 - s.frameScale) * 100)}
          min={0}
          max={100}
          unit="%"
          onChange={(v) => set({ frameScale: 1 - v / 100 })}
        />
        <p className="mb-3.5 mt-2 text-xs leading-relaxed text-faint">
          {t.frame.showMoreHint}
        </p>
        <Toggle
          label={speakerMode ? t.frame.speaker : t.frame.face}
          hint={
            speakerMode
              ? t.frame.speakerHint
              : hasFace
                ? t.frame.faceFound
                : t.frame.faceMissing
          }
          checked={s.autoCrop}
          onChange={(v) => set({ autoCrop: v })}
        />
        {!s.autoCrop && (
          <div className="mt-3">
            <Slider label={t.frame.horizontal} value={s.cropX} min={0} max={100} unit="%" onChange={(v) => set({ cropX: v })} />
          </div>
        )}
          </>
        )}
      </Panel>

      <Panel title={t.extras.title}>
        <div className="space-y-3.5">
          <Toggle label={t.extras.hook} hint={t.extras.hookHint} checked={s.hookOn} onChange={(v) => set({ hookOn: v })} />
          {s.hookOn && (
            <>
              <label htmlFor="hook" className="sr-only">
                {t.extras.hookText}
              </label>
              <textarea
                id="hook"
                value={hook}
                onChange={(e) => onHook(e.target.value)}
                rows={2}
                maxLength={80}
                className="field-sizing-content w-full resize-none rounded-md border border-line-strong bg-raised px-2.5 py-2 text-sm outline-none focus:border-dim"
              />
              {/* Три хука на выбор: нажал — встал в поле. Нет вариантов (старый проект) — кнопка их придумает */}
              {onHookIdeas && (
                <div className="space-y-1.5">
                  {hookIdeas?.map((h) => {
                    const on = hook.trim() === h.text;
                    return (
                      <button
                        key={h.kind + h.text}
                        type="button"
                        aria-pressed={on}
                        onClick={() => onHook(h.text)}
                        className={`flex w-full cursor-pointer items-baseline gap-2 rounded-md border px-2.5 py-1.5 text-left text-[13px] leading-snug transition-colors ${
                          on ? "border-signal bg-signal/10" : "border-line hover:border-line-strong hover:bg-raised"
                        }`}
                      >
                        <span className="w-[78px] shrink-0 font-mono text-[10px] uppercase tracking-wider text-faint">
                          {t.extras.hookKinds[h.kind] ?? h.kind}
                        </span>
                        <span className="min-w-0">{h.text}</span>
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={onHookIdeas}
                    disabled={hookIdeasBusy}
                    className="flex cursor-pointer items-center gap-1.5 py-0.5 text-[12px] text-dim transition-colors hover:text-fg disabled:cursor-wait disabled:opacity-60"
                  >
                    {hookIdeasBusy ? (
                      <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {hookIdeas?.length ? t.extras.hookMore : t.extras.hookIdeas}
                  </button>
                  {hookIdeasError && (
                    <p role="alert" className="text-xs text-rec">
                      {hookIdeasError}
                    </p>
                  )}
                </div>
              )}
            </>
          )}
          <Toggle label={t.extras.pauses} hint={t.extras.pausesHint} checked={s.removePauses} onChange={(v) => set({ removePauses: v })} />
          <Toggle
            label={t.extras.fillers}
            hint={t.extras.fillersHint}
            checked={s.removeFillers}
            onChange={(v) => set({ removeFillers: v })}
          />
          <Toggle
            label={t.extras.zoom}
            hint={t.extras.zoomHint}
            checked={s.zoom}
            onChange={(v) => set({ zoom: v })}
          />
          <Toggle label={t.extras.progress} hint={t.extras.progressHint} checked={s.progressBar} onChange={(v) => set({ progressBar: v })} />
          <Toggle label={t.extras.emoji} hint={t.extras.emojiHint} checked={s.emoji} onChange={(v) => set({ emoji: v })} />
        </div>
      </Panel>

      <Panel title={a.tempo.title}>
        <SpeedPicker
          value={s.speed}
          onChange={(v) => set({ speed: v })}
          clipLength={clipLength}
        />
      </Panel>

      <Panel title={t.sound.title}>
        <div className="space-y-3.5">
          <VoiceVolume value={s.voiceVolume} onChange={(v) => set({ voiceVolume: v })} />
          <div>
            <Toggle label={a.clean.title} hint={a.clean.hint} checked={s.cleanAudio} onChange={(v) => set({ cleanAudio: v })} />
            {/* В превью звук не обрабатываем: исходник с другого адреса браузер в WebAudio не отдаёт (вышла бы тишина) */}
            {s.cleanAudio && <p className="mt-1.5 text-xs leading-relaxed text-dim">{a.clean.note}</p>}
          </div>
          <div>
            <p id="sfx-style" className="mb-2 text-sm">
              {t.sound.fx}
            </p>
            <div role="radiogroup" aria-labelledby="sfx-style" className="grid grid-cols-3 rounded-md border border-line-strong p-0.5">
              {SFX_STYLES.map((id) => (
                <button
                  key={id}
                  role="radio"
                  aria-checked={s.sfx === id}
                  onClick={() => set({ sfx: id })}
                  className={`flex h-8 cursor-pointer items-center justify-center rounded text-[13px] transition-colors ${
                    s.sfx === id ? "bg-fg text-ink" : "text-dim hover:text-fg"
                  }`}
                >
                  {t.sound.styles[id]}
                </button>
              ))}
            </div>
            {s.sfx !== "off" && (
              <p className="mt-2 text-xs leading-relaxed text-faint">{s.sfx === "punchy" ? t.sound.punchyHint : t.sound.cleanHint}</p>
            )}
            {s.sfx !== "off" && !s.zoom && !s.emoji && <p className="mt-1.5 text-xs leading-relaxed text-dim">{t.sound.needsVisuals}</p>}
          </div>
          {s.sfx !== "off" && (
            <>
              <Toggle label={t.sound.meme} hint={t.sound.memeHint} checked={s.sfxMeme} onChange={(v) => set({ sfxMeme: v })} />
              <Slider label={t.sound.volume} value={s.sfxVolume} min={0} max={100} unit="%" onChange={(v) => set({ sfxVolume: v })} />
            </>
          )}
        </div>
        <MusicPicker s={s} set={set} />
      </Panel>

      <Panel title={t.watermark.title}>
        {isPaidPlan(plan) ? (
          <div className="space-y-3.5">
            <div className="flex items-center justify-between text-sm">
              <span className="text-dim">{t.watermark.off}</span>
              <PlanBadge plan={plan} />
            </div>
            <Toggle label={t.watermark.badge} hint={t.watermark.badgeHint} checked={s.badge} onChange={(v) => set({ badge: v })} />
          </div>
        ) : (
          <div className="flex items-center justify-between text-sm">
            <span className="text-dim">{t.watermark.free}</span>
            <Link href="/#pricing" className="text-fg underline decoration-line-strong underline-offset-4 hover:decoration-fg">
              {t.watermark.remove}
            </Link>
          </div>
        )}
      </Panel>
    </>
  );
}

const SFX_STYLES: SfxStyle[] = ["off", "clean", "punchy"];

/**
 * «Скорость» в «Темпе»: 1×–1,5×. Превью играет с той же скоростью (высота голоса сохраняется), а под кнопками —
 * сколько будет длиться клип.
 */
function SpeedPicker({
  value,
  onChange,
  clipLength,
}: {
  value: number;
  onChange: (v: number) => void;
  clipLength: number;
}) {
  const locale = useLocale();
  const t = av[locale].tempo;
  return (
    <div>
      <p id="clip-speed" className="mb-2 text-sm">
        {t.speed}
      </p>
      <div role="radiogroup" aria-labelledby="clip-speed" className="grid grid-cols-6 rounded-md border border-line-strong p-0.5">
        {SPEEDS.map((v) => (
          <button
            key={v}
            role="radio"
            aria-checked={Math.abs(value - v) < 0.001}
            onClick={() => onChange(v)}
            className={`flex h-8 cursor-pointer items-center justify-center rounded font-mono text-[12px] tabular-nums transition-colors ${
              Math.abs(value - v) < 0.001 ? "bg-fg text-ink" : "text-dim hover:text-fg"
            }`}
          >
            {speedLabel(v, locale)}
          </button>
        ))}
      </div>
      <p className="mt-2 text-xs leading-relaxed text-faint">{t.hint}</p>
      {value > 1 && clipLength > 0 && (
        <p className="mt-1.5 font-mono text-xs tabular-nums text-dim">
          {t.length(formatTime(clipLength), formatTime(clipLength / value))}
        </p>
      )}
    </div>
  );
}

/** Обычное место субтитров в каждом формате (доля высоты, %) */
const CAPTION_Y: Record<Aspect, number> = { "9:16": 68, "1:1": 78, "16:9": 84 };
/** «Вебка + игра»: субтитры на стыке — вебка занимает верхние 40% (STREAM_TOP) */
export const STREAM_CAPTION_Y = Math.round(STREAM_TOP * 100);
/** Субтитры стоят на стыке окон («пополам» или «вебка + игра») — их не двигали */
const isSeamY = (y: number) => y === 50 || y === STREAM_CAPTION_Y;

/** Смена формата: субтитры — на обычное место формата (если их не двигали), вертикальное видео в 16:9 — целиком */
function formatPatch(s: Settings, aspect: Aspect, sourceAspect: number): Partial<Settings> {
  const patch: Partial<Settings> = { aspect };
  const standard = Object.values(CAPTION_Y).includes(s.captionY) || isSeamY(s.captionY);
  // «Вебка + игра» — только в 9:16: в другом формате обычный кадр
  if (s.layout === "stream" && aspect !== "9:16") {
    patch.layout = "single";
    if (standard) patch.captionY = CAPTION_Y[aspect];
    return patch;
  }
  if (standard) patch.captionY = s.layout === "split" ? (aspect === "16:9" ? CAPTION_Y[aspect] : 50) : CAPTION_Y[aspect];
  if (sourceAspect < 1 && aspect === "16:9") patch.frameScale = 0;
  else if (sourceAspect < 1 && s.aspect === "16:9" && s.frameScale === 0) patch.frameScale = 1;
  return patch;
}

/** Маленький прямоугольник пропорции формата */
function AspectIcon({ aspect }: { aspect: Aspect }) {
  const [w, h] = aspect === "9:16" ? [7, 12] : aspect === "16:9" ? [13, 8] : [10, 10];
  return <span aria-hidden="true" className="inline-block rounded-[2px] border-[1.5px] border-current" style={{ width: w, height: h }} />;
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="border-b border-line p-4">
      <h3 className="mb-3 font-mono text-[11px] uppercase tracking-wider text-faint">{title}</h3>
      {children}
    </div>
  );
}

function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3">
      <span>
        <span className="block text-sm">{label}</span>
        {hint && <span className="block text-xs text-faint">{hint}</span>}
      </span>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="peer sr-only" />
      <span
        aria-hidden="true"
        className="relative h-5 w-9 shrink-0 rounded-full bg-line-strong transition-colors after:absolute after:left-0.5 after:top-0.5 after:h-4 after:w-4 after:rounded-full after:bg-fg after:transition-transform peer-checked:bg-signal peer-checked:after:translate-x-4 peer-checked:after:bg-ink peer-focus-visible:outline-2 peer-focus-visible:outline-signal"
      />
    </label>
  );
}

function Slider({
  label,
  value,
  min,
  max,
  unit,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  unit: string;
  onChange: (v: number) => void;
}) {
  return (
    <label className="mt-3 block first:mt-0">
      <span className="flex justify-between text-sm">
        <span className="text-dim">{label}</span>
        <span className="font-mono text-xs tabular-nums text-fg">
          {value}
          {unit}
        </span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(+e.target.value)}
        className="mt-2 w-full cursor-pointer accent-[#ffd60a]"
      />
    </label>
  );
}

function MusicPicker({ s, set }: { s: Settings; set: (patch: Partial<Settings>) => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const custom = s.music?.startsWith("custom:");
  const t = inspector[useLocale()].music;

  async function onFile(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setErr("");
    try {
      const { id, name } = await uploadMusic(file);
      set({ music: `custom:${id}`, musicName: name });
    } catch (e) {
      setErr(e instanceof Error ? e.message : t.uploadFailed);
    } finally {
      setBusy(false);
    }
  }

  const chip = (on: boolean) =>
    `flex h-8 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-[13px] transition-colors ${
      on ? "border-signal bg-signal/10 text-fg" : "border-line-strong text-dim hover:text-fg"
    }`;

  return (
    <div className="mt-5">
      <p className="mb-2.5 flex items-center gap-1.5 text-[13px] text-dim">
        <Music className="h-3.5 w-3.5" aria-hidden="true" /> {t.title}
      </p>
      <div className="flex flex-wrap gap-1.5">
        <button className={chip(!s.music)} onClick={() => set({ music: null })}>
          {t.none}
        </button>
        {MUSIC_TRACKS.map((tr) => (
          <button key={tr.id} className={chip(s.music === tr.id)} onClick={() => set({ music: tr.id })}>
            {t.tracks[tr.id] ?? tr.name}
          </button>
        ))}
        <button className={chip(Boolean(custom))} onClick={() => fileRef.current?.click()} disabled={busy}>
          {busy ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
          <span className="max-w-[120px] truncate">{custom ? s.musicName : t.custom}</span>
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="audio/*"
          hidden
          onChange={(e) => onFile(e.target.files?.[0])}
        />
      </div>
      {err && <p className="mt-2 text-xs text-rec">{err}</p>}
      {s.music && (
        <div className="mt-3">
          <Slider label={t.volume} value={s.musicVolume} min={5} max={100} unit="%" onChange={(v) => set({ musicVolume: v })} />
          <p className="mt-2 text-xs text-faint">{t.volumeHint}</p>
        </div>
      )}
    </div>
  );
}
