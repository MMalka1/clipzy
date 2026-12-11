import { Fragment } from "react";
import Link from "next/link";
import {
  ArrowDown,
  ArrowRight,
  AudioLines,
  Captions,
  Crop,
  Languages,
  Plus,
  RectangleVertical,
  ScanFace,
  Send,
  Sparkles,
  Type,
} from "lucide-react";
import BuyPro from "@/components/BuyPro";
import JsonLd from "@/components/JsonLd";
import LangSwitch from "@/components/LangSwitch";
import Logo from "@/components/Logo";
import PromoBanner from "@/components/PromoBanner";
import SiteFooter from "@/components/SiteFooter";
import SiteMenu from "@/components/SiteMenu";
import UserMenu from "@/components/UserMenu";
import AutoVideo from "@/components/night/AutoVideo";
import CountUp from "@/components/night/CountUp";
import PlanPick from "@/components/night/PlanPick";
import ReleaseCountdown from "@/components/night/ReleaseCountdown";
import ScrollFx from "@/components/night/ScrollFx";
import StyleStudio from "@/components/night/StyleStudio";
import TrailerEmbed from "@/components/night/TrailerEmbed";
import landing from "@/i18n/dict/landing";
import night from "@/i18n/dict/night";
import { getLocale } from "@/i18n/server";
import { cssVars } from "@/lib/cssVars";
import { appLd, faqLd } from "@/lib/structured-data";
import { SUPPORT } from "@/lib/support";

/** Абзац по словам: пока листают, слова «произносятся» по одному, как субтитры (night.css, .n-words) */
function Words({ text, className = "", as: Tag = "p", id }: { text: string; className?: string; as?: "p" | "h2"; id?: string }) {
  const words = text.split(" ");
  return (
    <Tag id={id} className={`n-words ${className}`} style={cssVars({ "--n": words.length })}>
      {words.map((w, i) => (
        <Fragment key={i}>
          <span style={cssVars({ "--i": i })}>{w}</span>{" "}
        </Fragment>
      ))}
    </Tag>
  );
}

/** Подпись раздела — как метка сцены в монтажном листе: номер, черта, название */
function Kicker({ num, children }: { num: string; children: React.ReactNode }) {
  return (
    <p className="n-kicker">
      <b>{num}</b>
      <i aria-hidden="true" />
      {children}
    </p>
  );
}

// ——— Дорожка «час записи»: столбики громкости (одни и те же при каждой сборке) и три сильных момента ———
// Плейхед доходит до конца дорожки к PLAY_END прокрутки сцены; момент «найден», когда плейхед прошёл его конец
const PLAY_END = 0.6;
const HITS = [
  { x0: 0.16, x1: 0.24, at: "09:36", reel: 1, len: 13 },
  { x0: 0.45, x1: 0.54, at: "27:00", reel: 2, len: 13 },
  { x0: 0.72, x1: 0.8, at: "43:12", reel: 3, len: 12 },
];
const BARS = 200;
const WAVE = (() => {
  let seed = 7;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let d = "";
  for (let i = 0; i < BARS; i++) {
    const x = i / BARS;
    const hot = HITS.some((h) => x >= h.x0 && x < h.x1);
    // тихая речь — низкие столбики, сильный момент — высокие; чуть «дыхания» синусом, чтобы не было ровной щётки
    const h = Math.round((hot ? 52 + rnd() * 44 : 8 + rnd() * 26 + Math.sin(i * 0.31) * 6) * 10) / 10;
    d += `M${i * 5 + 1} ${50 - h / 2}h3v${h}h-3z`;
  }
  return d;
})();

/**
 * Главная в тёмной теме — «страница монтируется, пока её листают»:
 * в буквах CLIPZY идёт ролик → камера пролетает сквозь букву → манифест читается как субтитры →
 * плейхед идёт по часу записи, сильные моменты падают в телефоны рилсами → кадр 16:9 сам становится 9:16 →
 * живая примерка стилей → цифры, функции, тарифы, вопросы.
 * Движение — за прокруткой (ScrollFx ставит --p) и одноразовые появления; без JS и с reduced-motion всё на месте.
 */
export default async function Home() {
  const locale = await getLocale();
  const t = landing[locale];
  const n = night[locale];
  const reel = (k: number) => ({ src: `/demo/reel-${k}${t.reelSuffix}.mp4`, poster: `/demo/reel-${k}${t.reelSuffix}.jpg` });
  const nav = [
    { href: "#example", label: t.nav.example },
    { href: "#features", label: t.nav.features },
    { href: "#pricing", label: t.nav.pricing },
    { href: "#faq", label: t.nav.faq },
  ];
  const phrases = t.playground.phrases;
  // GTA 6 выходит 19 ноября 2026 (единого часа запуска Rockstar не называла — считаем до полуночи по Москве)
  const GTA_RELEASE = Date.UTC(2026, 10, 18, 21);
  // eslint-disable-next-line react-hooks/purity -- страница рендерится на сервере на каждый запрос, «сейчас» здесь уместно
  const gtaOut = Date.now() >= GTA_RELEASE;
  const planBullets = (note: string) => note.split(/[;,]\s+/).filter(Boolean);

  return (
    <div className="night min-h-dvh">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-full focus:bg-fg focus:px-4 focus:py-3 focus:text-ink"
      >
        {t.skip}
      </a>

      <PromoBanner />

      {/* Шапка — плавающая «таблетка» */}
      <header className="n-head">
        <div className="flex items-center justify-between gap-3 py-2 pl-4 pr-2">
          <Logo label={t.logoHome} />
          <nav aria-label={t.navMain} className="hidden items-center gap-8 lg:flex">
            {nav.map((x) => (
              <a key={x.href} href={x.href} className="n-navlink">
                {x.label}
              </a>
            ))}
          </nav>
          <div className="flex items-center gap-1.5 min-[380px]:gap-2">
            <div className="hidden sm:flex">
              <LangSwitch />
            </div>
            <div className="max-[379px]:hidden">
              <UserMenu compact />
            </div>
            <Link href="/app" className="n-btn n-btn-sm">
              <span className="sm:hidden">{t.tryIt}</span>
              <span className="hidden sm:inline">{t.tryItLong}</span>
            </Link>
            <SiteMenu items={nav} labels={t.menu} navLabel={t.navMain} />
          </div>
        </div>
      </header>

      {/* Ползунок прокрутки справа (только на широком экране) */}
      <div className="n-hud" data-hud aria-hidden="true">
        <span className="n-hud-rail">
          <i />
        </span>
      </div>

      <main id="main">
        {/* ——— 01. Заставка: в буквах идёт ролик; при прокрутке камера пролетает сквозь «I», вспышка — и манифест ——— */}
        <section className="n-hero n-pin" data-fx="pin" aria-labelledby="hero-title">
          <div className="n-stage">
            <div className="n-hero-screen" data-spot>
              <div className="n-mask" aria-hidden="true">
                {/* Под словом — ролик ровно по его размеру: полоса из пяти планов, границы планов совпадают с границами
                    букв (public/demo/wordreel.mp4). Буквы-«призраки» поверх ролика делают его чёрно-белым по одной букве:
                    наведённая буква (и волна раз в несколько секунд) показывает свой план в цвете */}
                <div className="n-mask-under">
                  <div className="n-mask-box" data-zoom>
                    <AutoVideo src="/demo/wordreel.mp4" poster="/demo/wordreel.jpg" label="" className="n-mask-video" />
                    <div className="n-mask-ghost">
                      {"CLIPZY".split("").map((ch, i) => (
                        <span key={i} data-zoom-at={i === 2 ? "" : undefined} style={cssVars({ "--i": i })}>
                          {ch}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
                <i className="n-mask-white" />
                <div className="n-mask-plate">
                  <div className="n-mask-word" data-zoom>
                    {"CLIPZY".split("").map((ch, i) => (
                      <span key={i} data-zoom-at={i === 2 ? "" : undefined} style={cssVars({ "--i": i })}>
                        {ch}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
              <div className="n-hero-foot">
                <div className="n-hero-copy">
                  <p className="n-hero-offer">{t.hero.badge}</p>
                  <h1 id="hero-title" className="n-hero-title">
                    {t.hero.title} <mark>{t.hero.titleMarker}</mark>
                  </h1>
                  <p className="n-hero-lead">{t.hero.lead}</p>
                </div>
                <div className="n-hero-actions">
                  <div className="n-hero-buttons">
                    <Link href="/app" className="n-btn">
                      {t.hero.cta}
                      <ArrowRight className="n-btn-arrow h-4 w-4" aria-hidden="true" />
                    </Link>
                    <a href="#example" className="n-btn n-btn-ghost">
                      {n.watch}
                      <ArrowDown className="h-4 w-4" aria-hidden="true" />
                    </a>
                  </div>
                  <ul className="n-hero-trust">
                    {t.hero.trust.map((x) => (
                      <li key={x}>{x}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
            <Words text={n.manifesto} className="n-manifesto" />
          </div>
        </section>

        {/* ——— 02. Дорожка: плейхед идёт по часу записи, сильные моменты падают в телефоны готовыми рилсами ——— */}
        <section id="example" className="n-tl n-pin" data-fx="pin" aria-labelledby="tl-title">
          <div className="n-stage">
            <div className="n-tl-inner">
              <div className="n-tl-head n-sec-head" data-in>
                <Kicker num="02">{n.timeline.kicker}</Kicker>
                <h2 id="tl-title" className="n-h2">
                  {n.timeline.title}
                </h2>
                <p className="n-sub">{n.timeline.text}</p>
              </div>

              <div className="n-tl-track" aria-hidden="true">
                <div className="n-tl-ruler">
                  {n.timeline.ruler.map((x) => (
                    <span key={x}>{x}</span>
                  ))}
                </div>
                <div className="n-tl-wave">
                  <svg viewBox="0 0 1000 100" preserveAspectRatio="none" className="n-wave">
                    <path d={WAVE} />
                  </svg>
                  <svg viewBox="0 0 1000 100" preserveAspectRatio="none" className="n-wave n-wave-played">
                    <path d={WAVE} />
                  </svg>
                  {HITS.map((h) => (
                    <div
                      key={h.at}
                      className="n-tl-hit"
                      style={cssVars({ "--x0": `${h.x0 * 100}%`, "--w": `${(h.x1 - h.x0) * 100}%`, "--t": h.x1 * PLAY_END })}
                    >
                      <svg viewBox={`${h.x0 * 1000} 0 ${(h.x1 - h.x0) * 1000} 100`} preserveAspectRatio="none">
                        <path d={WAVE} />
                      </svg>
                      <span className="n-tl-hit-label">
                        <span>{n.timeline.hit} · </span>
                        {h.at}
                      </span>
                    </div>
                  ))}
                  <div className="n-tl-playhead">
                    <span data-scrub="3600" data-scrub-end={PLAY_END}>
                      60:00
                    </span>
                  </div>
                </div>
              </div>

              {/* от каждого найденного момента к его клипу тянется линия */}
              <div className="n-tl-links" aria-hidden="true">
                {HITS.map((h, i) => (
                  <i key={h.at} style={cssVars({ "--x": (h.x0 + h.x1) / 2, "--k": i - 1, "--t": h.x1 * PLAY_END })} />
                ))}
              </div>

              <ol className="n-tl-clips">
                {HITS.map((h, i) => (
                  <li key={h.at} className="n-tl-clip" style={cssVars({ "--t": h.x1 * PLAY_END })}>
                    <div className="n-reel">
                      <AutoVideo {...reel(h.reel)} label={`${n.timeline.clip} ${i + 1}`} className="h-full w-full object-cover" />
                    </div>
                    <p className="n-tl-clip-meta">
                      <b>
                        {n.timeline.clip} 0{i + 1}
                      </b>
                      <span>
                        {h.len} {n.timeline.sec}
                      </span>
                    </p>
                  </li>
                ))}
              </ol>
              <p className="n-tl-done">{n.timeline.done}</p>
            </div>
          </div>
        </section>

        {/* ——— 03. Кадр сам: широкий кадр подкаста → окно 9:16 на лице → готовый рилс выходит вперёд ——— */}
        <section className="n-crop n-pin" data-fx="pin" aria-labelledby="crop-title">
          <div className="n-stage">
            <div className="n-crop-grid">
              <div className="n-crop-copy">
                <div className="n-sec-head" data-in>
                  <Kicker num="03">{n.crop.kicker}</Kicker>
                  <h2 id="crop-title" className="n-h2">
                    {n.crop.title}
                  </h2>
                </div>
                <ol className="n-steps">
                  {n.crop.steps.map(([title, text], i) => (
                    <li key={title} className="n-step">
                      <span className="n-step-num">0{i + 1}</span>
                      <span>
                        <strong>{title}</strong>
                        <span className="mt-1 block text-[15px] leading-relaxed text-dim">{text}</span>
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
              <div className="n-crop-frame">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/demo/source.jpg" alt={t.example.sourceAlt} loading="lazy" decoding="async" className="n-crop-src" />
                <i className="n-crop-scan" aria-hidden="true" />
                <i className="n-crop-face" aria-hidden="true">
                  <span>{t.example.face}</span>
                </i>
                <div className="n-crop-win">
                  <span className="n-crop-tag">{n.crop.tag}</span>
                  <div className="n-crop-reel">
                    <AutoVideo {...reel(3)} label={t.example.reelLabel} className="h-full w-full object-cover" />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ——— 04. Примерка стилей: выбирают стиль и цвет — ролик в телефоне меняется сразу ——— */}
        <section id="styles" className="n-sec scroll-mt-20" aria-labelledby="styles-title">
          <div data-in className="n-sec-head">
            <Kicker num="04">{n.studio.kicker}</Kicker>
            <h2 id="styles-title" className="n-h2">
              {t.styles.title}
            </h2>
            <p className="n-sub">{n.studio.count}</p>
          </div>
          <div data-in className="mt-12" style={cssVars({ "--d": "120ms" })}>
            <StyleStudio />
          </div>
        </section>

        {/* ——— 05. Стримерам: GTA 6, отсчёт до релиза и схема клипа «вебка сверху, игра снизу» ——— */}
        <section className="n-gta" aria-labelledby="gta-title">
          <div className="n-sec n-gta-grid">
            <div>
              <div data-in className="n-sec-head">
                <Kicker num="05">{n.stream.kicker}</Kicker>
                <h2 id="gta-title" className="n-h2">
                  <span className="n-gta-name">{n.stream.game}</span> {gtaOut ? n.stream.titleOut : n.stream.title}
                </h2>
                <p className="n-sub">{n.stream.text}</p>
              </div>
              {!gtaOut && (
                <div data-in style={cssVars({ "--d": "150ms" })}>
                  <ReleaseCountdown target={GTA_RELEASE} units={n.stream.units} label={n.stream.until} />
                </div>
              )}
              <ul data-in className="n-gta-points" style={cssVars({ "--d": "220ms" })}>
                {n.stream.points.map((x) => (
                  <li key={x}>
                    <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                    {x}
                  </li>
                ))}
              </ul>
              <div data-in className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-3" style={cssVars({ "--d": "300ms" })}>
                <Link href="/app" className="n-btn">
                  {n.stream.cta}
                  <ArrowRight className="n-btn-arrow h-4 w-4" aria-hidden="true" />
                </Link>
                <span className="n-trust">{n.stream.plan}</span>
              </div>
            </div>

            {/* схема готового клипа со стрима: вебка — наш демо-ролик, в окне игры — официальный трейлер GTA 6
                (если YouTube не открылся — нарисованная заставка под ним) */}
            <figure data-in data-spot className="n-gta-fig" style={cssVars({ "--d": "120ms" })} aria-hidden="true">
              <div className="n-gta-phone">
                <div className="n-gta-cam">
                  <AutoVideo src="/demo/loop.mp4" poster="/demo/loop.jpg" label="" className="h-full w-full object-cover" />
                  <i>{n.stream.cam}</i>
                </div>
                <div className="n-gta-game">
                  <span className="n-gta-sun" />
                  <svg viewBox="0 0 270 290" preserveAspectRatio="xMidYMax slice" fill="none" stroke="#14061f" strokeLinecap="round">
                    <g strokeWidth="5">
                      <path d="M52 290Q60 190 44 118" />
                      <path d="M222 290Q214 210 232 150" />
                    </g>
                    <g strokeWidth="4.5">
                      <path d="M44 118Q20 96 0 108M44 118Q30 84 8 74M44 118Q46 82 34 62M44 118Q64 88 86 86M44 118Q72 104 92 118" />
                      <path d="M232 150Q208 132 190 142M232 150Q218 120 198 112M232 150Q236 118 226 100M232 150Q252 124 270 124M232 150Q256 140 270 152" />
                    </g>
                  </svg>
                  <span className="n-gta-road" />
                  {/* поверх заставки — официальный трейлер GTA 6 с канала Rockstar Games (встроенный плеер YouTube) */}
                  <TrailerEmbed id="VQRLujxTm3c" start={46} end={96} title="Grand Theft Auto VI Trailer 2" />
                  <span className="n-gta-hook">{n.stream.hook}</span>
                  <i>{n.stream.play}</i>
                </div>
                <span className="cap cap-beat n-gta-cap">
                  {n.stream.caption.map((w, i) => (
                    <span key={i} className="cap-w" style={cssVars({ "--i": i })}>
                      {w}
                    </span>
                  ))}
                </span>
              </div>
              <figcaption>{n.stream.note}</figcaption>
            </figure>
          </div>
        </section>

        {/* ——— 06. Цифры: досчитывают, полосы заполняются ——— */}
        <section className="n-sec" aria-labelledby="stats-title">
          <div data-in className="n-sec-head">
            <Kicker num="06">{n.stats.kicker}</Kicker>
            <h2 id="stats-title" className="n-h2">
              {n.stats.title}
            </h2>
          </div>
          <ul className="n-stats mt-12">
            {n.stats.items.map((s, i) => (
              <li key={s.label} data-in className="n-stat" style={cssVars({ "--d": `${i * 110}ms` })}>
                <span className="n-stat-num">
                  <CountUp value={s.value} decimals={s.decimals ?? 0} suffix={s.suffix} locale={locale} />
                </span>
                <span className="n-stat-bar" aria-hidden="true">
                  <i />
                </span>
                <span className="text-[15px] leading-snug text-dim">{s.label}</span>
              </li>
            ))}
          </ul>
        </section>

        {/* ——— 06. Что умеет: живые мини-демо и плитки со светом под мышью ——— */}
        <section id="features" className="n-sec scroll-mt-20" aria-labelledby="features-title">
          <div data-in className="n-sec-head">
            <Kicker num="07">{n.features.kicker}</Kicker>
            <h2 id="features-title" className="n-h2">
              {t.features.title}
            </h2>
          </div>
          <div className="n-bento mt-12">
            {/* Субтитры в такт: слова загораются по очереди */}
            <article data-in data-spot className="n-tile n-tile-wide">
              <div className="n-demo n-demo-kara" aria-hidden="true">
                <span className="cap cap-beat">
                  {phrases[0].map((w, i) => (
                    <span key={w} className="cap-w" style={cssVars({ "--i": i })}>
                      {w}
                    </span>
                  ))}
                </span>
              </div>
              <h3 className="n-tile-title">
                <Captions className="h-5 w-5" aria-hidden="true" />
                {t.features.demos.karaoke.title}
              </h3>
              <p className="n-tile-text">{t.features.demos.karaoke.text}</p>
            </article>

            {/* Вырезает «э-э»: паразиты зачёркиваются и гаснут */}
            <article data-in data-spot className="n-tile" style={cssVars({ "--d": "90ms" })}>
              <div className="n-demo n-demo-fill" aria-hidden="true">
                <p className="n-fill-raw">
                  {t.features.demos.fillers.raw.map(([w, filler], i) => (
                    <Fragment key={i}>
                      <span className={filler ? "is-filler" : undefined} style={cssVars({ "--i": i })}>
                        {w}
                      </span>{" "}
                    </Fragment>
                  ))}
                </p>
                <span className="n-fill-count">{t.features.demos.fillers.count}</span>
              </div>
              <h3 className="n-tile-title">
                <AudioLines className="h-5 w-5" aria-hidden="true" />
                {t.features.demos.fillers.title}
              </h3>
              <p className="n-tile-text">{t.features.demos.fillers.text}</p>
            </article>

            {/* Хук: плашка въезжает на кадр */}
            <article data-in data-spot className="n-tile" style={cssVars({ "--d": "90ms" })}>
              <div className="n-demo n-demo-hook" aria-hidden="true">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/demo/loop-still.jpg" alt="" loading="lazy" decoding="async" />
                <span className="n-hook-plate">{t.features.demos.hook.plate}</span>
              </div>
              <h3 className="n-tile-title">
                <Sparkles className="h-5 w-5" aria-hidden="true" />
                {t.features.demos.hook.title}
              </h3>
              <p className="n-tile-text">{t.features.demos.hook.text}</p>
            </article>

            {/* Двое в кадре — пополам: два окна из одного широкого кадра, субтитры на стыке */}
            <article data-in data-spot className="n-tile n-tile-wide" style={cssVars({ "--d": "180ms" })}>
              <div className="n-demo n-demo-split" aria-hidden="true">
                <div className="n-split-phone">
                  <i className="n-split-a" />
                  <i className="n-split-b" />
                  <span className="cap cap-box n-split-cap">
                    {t.features.demos.split.caption.map((w, i) => (
                      <span key={i} className={i === 2 ? "cap-w on" : i < 2 ? "cap-w past" : "cap-w"}>
                        {w}
                      </span>
                    ))}
                  </span>
                </div>
              </div>
              <h3 className="n-tile-title">
                <RectangleVertical className="h-5 w-5" aria-hidden="true" />
                {t.features.demos.split.title}
              </h3>
              <p className="n-tile-text">{t.features.demos.split.text}</p>
            </article>
          </div>

          <ul className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {t.features.items.map(([title, text], i) => {
              const Icon = [ScanFace, Type, AudioLines, Languages, Crop, Captions][i] ?? Sparkles;
              return (
                <li key={title} data-in data-spot className="n-tile n-tile-sm" style={cssVars({ "--d": `${(i % 3) * 90}ms` })}>
                  <h3 className="n-tile-title">
                    <Icon className="h-5 w-5" aria-hidden="true" />
                    {title}
                  </h3>
                  <p className="n-tile-text">{text}</p>
                </li>
              );
            })}
          </ul>
        </section>

        {/* ——— Бегущая строка фактов: контурная влево, сплошная вправо ——— */}
        <div className="n-marquee" aria-hidden="true">
          {[t.tape.a, t.tape.b].map((row, r) => (
            <div key={r} className={`n-marquee-row ${r ? "is-solid" : ""}`}>
              {[0, 1].map((copy) => (
                <span key={copy} className="n-marquee-track">
                  {row.map((x) => (
                    <Fragment key={x}>
                      <span>{x}</span>
                      <i />
                    </Fragment>
                  ))}
                </span>
              ))}
            </div>
          ))}
        </div>

        {/* ——— 07. Тарифы: огромное слово позади едет за прокруткой, по рамке среднего бежит огонёк ——— */}
        <section id="pricing" className="n-plans scroll-mt-16" data-fx="view" aria-labelledby="pricing-title">
          <p className="n-ghost" aria-hidden="true">
            {n.plans.ghost}
          </p>
          <div className="n-sec relative">
            <div data-in className="n-sec-head mx-auto text-center">
              <Kicker num="08">{n.plans.kicker}</Kicker>
              <h2 id="pricing-title" className="n-h2">
                {t.pricing.title}
              </h2>
              <p className="n-sub mx-auto">{t.pricing.lead}</p>
            </div>
            <ul className="n-plan-grid mt-14">
              {t.pricing.plans.map((p, i) => {
                const id = p.name.toLowerCase();
                return (
                  <li
                    key={p.name}
                    data-in
                    data-spot
                    className={`n-plan ${p.featured ? "is-featured" : ""}`}
                    style={cssVars({ "--d": `${[120, 0, 240][i] ?? 0}ms` })}
                  >
                    {p.featured && <span className="n-plan-badge">{n.plans.popular}</span>}
                    <h3 className="font-mono text-[13px] uppercase tracking-[0.2em] text-dim">{p.name}</h3>
                    <p className="mt-4 flex items-baseline gap-2">
                      <span className="n-plan-price">{p.price}</span>
                      {p.per && <span className="text-sm text-faint">{p.per}</span>}
                    </p>
                    <p className="mt-1 min-h-5 text-[13px] text-faint">{p.perDay}</p>
                    <ul className="mt-6 space-y-2.5 text-[15px] leading-snug">
                      {planBullets(p.note).map((b) => (
                        <li key={b} className="flex gap-2.5">
                          <Plus className="n-sig mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>{b}</span>
                        </li>
                      ))}
                    </ul>
                    {id === "pro" || id === "studio" ? (
                      <PlanPick plan={id} className={`n-btn mt-8 w-full justify-center ${p.featured ? "" : "n-btn-ghost"}`}>
                        {n.plans.choose} {p.name}
                      </PlanPick>
                    ) : (
                      <Link href="/app" className="n-btn n-btn-ghost mt-8 w-full justify-center">
                        {n.plans.start}
                      </Link>
                    )}
                  </li>
                );
              })}
            </ul>
            <div id="buy" className="n-buy mt-16 scroll-mt-28" data-in>
              <BuyPro />
            </div>
          </div>
        </section>

        {/* ——— 08. Вопросы и письмо автора ——— */}
        <section id="faq" aria-labelledby="faq-title" className="n-sec grid scroll-mt-20 grid-cols-1 gap-12 md:grid-cols-[minmax(0,0.85fr)_minmax(0,1.4fr)]">
          <div className="md:sticky md:top-28 md:self-start">
            <div data-in className="n-sec-head">
              <Kicker num="09">{n.faq.kicker}</Kicker>
              <h2 id="faq-title" className="n-h2">{t.faq.title}</h2>
            </div>
            <aside data-in data-spot className="n-tile n-letter mt-8" style={cssVars({ "--d": "120ms" })}>
              <h3 className="text-[19px] font-bold">{t.letter.title}</h3>
              <div className="mt-3 space-y-3 text-[15px] leading-relaxed text-dim">
                {t.letter.paragraphs.map((p) => (
                  <p key={p}>{p}</p>
                ))}
              </div>
              <p className="mt-4 font-mono text-xs uppercase tracking-wider text-faint">— {t.letter.signature}</p>
              {SUPPORT.telegram && (
                <a href={`https://t.me/${SUPPORT.telegram}`} rel="noopener" className="n-btn n-btn-ghost mt-5">
                  <Send className="h-4 w-4" aria-hidden="true" />
                  {t.letter.cta}
                </a>
              )}
            </aside>
          </div>
          <div className="n-faq">
            {t.faq.items.map(([q, a], i) => (
              <details key={q} name="faq" open={i === 0} data-in className="n-faq-item" style={cssVars({ "--d": `${Math.min(i, 6) * 50}ms` })}>
                <summary>
                  {q}
                  <span className="n-faq-icon" aria-hidden="true">
                    <Plus className="n-faq-plus h-4 w-4" />
                  </span>
                </summary>
                <p>{a}</p>
              </details>
            ))}
          </div>
        </section>

        {/* ——— Финал ——— */}
        <section className="n-final" data-fx="view" aria-labelledby="final-title">
          {/* по бокам — готовые рилсы: то, что получится из записи (только на широком экране) */}
          <div className="n-final-reels" aria-hidden="true">
            {[1, 3, 2, 0].map((k, i) => (
              <div key={i} className="n-final-reel" style={cssVars({ "--i": i })}>
                <AutoVideo
                  src={k ? reel(k).src : "/demo/loop.mp4"}
                  poster={k ? reel(k).poster : "/demo/loop.jpg"}
                  label=""
                  className="h-full w-full object-cover"
                />
              </div>
            ))}
          </div>
          <div className="relative mx-auto max-w-5xl px-5 py-28 text-center md:py-40">
            <Words as="h2" id="final-title" text={t.final.title} className="n-final-title" />
            <p data-in className="mx-auto mt-6 max-w-lg text-[16px] leading-relaxed text-dim sm:text-lg" style={cssVars({ "--d": "120ms" })}>
              {t.final.text}
            </p>
            <div data-in className="mt-10 flex flex-col items-center gap-4" style={cssVars({ "--d": "220ms" })}>
              <Link href="/app" className="n-btn n-btn-lg">
                {t.final.cta}
                <ArrowRight className="n-btn-arrow h-5 w-5" aria-hidden="true" />
              </Link>
              <span className="n-trust">{t.final.note}</span>
            </div>
          </div>
        </section>
        <ScrollFx />
      </main>

      <SiteFooter logoLabel={t.logoHome} variant="night" />
      <JsonLd data={appLd(locale)} />
      <JsonLd data={faqLd(t.faq.items)} />
    </div>
  );
}
