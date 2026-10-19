"use client";

import { useEffect, useRef, useState } from "react";
import { Download, Share2 } from "lucide-react";
import { useLocale } from "@/i18n/client";
import type { Locale } from "@/i18n/config";
import profile from "@/i18n/dict/profile";

type Recap = { month: string; clips: number; videos: number; cinema: number; name: string };

/** Сколько минут монтажа руками уходит на один клип: найти кусок, вырезать, перекадрировать, расставить субтитры */
const MANUAL_MIN = 12;
const W = 1080;
const H = 1920;

/** Имя семейства шрифта из next/font (CSS-переменная) — им и рисуем на холсте */
function family(v: string, fallback: string) {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(v).trim();
  return raw || fallback;
}

/** Зерно бумаги: детерминированные точки (одинаково при каждом рисовании) */
function grain(ctx: CanvasRenderingContext2D, n: number, color: string) {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  ctx.fillStyle = color;
  for (let i = 0; i < n; i++) ctx.fillRect(rnd() * W, rnd() * H, 1 + rnd() * 1.6, 1 + rnd() * 1.6);
}

/** Картинка 1080×1920 «Итоги месяца»: лист бумаги со скотчем на крафте, месяц под маркером, цифры, штамп */
async function draw(canvas: HTMLCanvasElement, r: Recap, locale: Locale) {
  const t = profile[locale].recap;
  const sans = family("--font-onest", "sans-serif");
  const display = family("--font-unbounded", sans);
  const hand = family("--font-caveat", "cursive");
  const mono = family("--font-jetbrains", "monospace");
  await Promise.all(
    [`800 100px ${display}`, `700 60px ${hand}`, `500 40px ${mono}`, `600 44px ${sans}`].map((f) => document.fonts.load(f).catch(() => null)),
  );

  const ctx = canvas.getContext("2d")!;
  canvas.width = W;
  canvas.height = H;
  // стол — крафт с зерном
  ctx.fillStyle = "#ece4d4";
  ctx.fillRect(0, 0, W, H);
  grain(ctx, 9000, "rgba(110, 84, 48, 0.07)");

  // лист чуть повёрнут, с тенью на стол
  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.rotate((-1.1 * Math.PI) / 180);
  ctx.translate(-W / 2, -H / 2);
  const x0 = 96;
  const y0 = 170;
  const sw = W - x0 * 2;
  const sh = H - 330;
  ctx.shadowColor = "rgba(60, 40, 10, 0.28)";
  ctx.shadowBlur = 50;
  ctx.shadowOffsetY = 24;
  ctx.fillStyle = "#fbf8f1";
  ctx.fillRect(x0, y0, sw, sh);
  ctx.shadowColor = "transparent";

  const left = x0 + 72;
  // шапка: моноширинный заголовок и красная линия учётной карточки
  ctx.fillStyle = "#17140f";
  ctx.font = `500 30px ${mono}`;
  ctx.letterSpacing = "6px";
  ctx.fillText(t.head.toUpperCase(), left, y0 + 110);
  ctx.letterSpacing = "0px";
  ctx.fillStyle = "rgba(184, 54, 26, 0.55)";
  ctx.fillRect(left, y0 + 140, sw - 144, 3);

  // «Маша, вот ваш» — синими чернилами
  ctx.fillStyle = "#2b3576";
  ctx.font = `700 64px ${hand}`;
  ctx.fillText(t.hello(r.name.trim().slice(0, 18)), left, y0 + 250);

  // месяц — крупно, под жёлтым маркером
  const [y, m] = r.month.split("-").map(Number);
  const monthName = new Intl.DateTimeFormat(locale === "ru" ? "ru-RU" : "en-US", { month: "long" }).format(new Date(Date.UTC(y, m - 1, 15)));
  const title = monthName[0].toUpperCase() + monthName.slice(1);
  let size = 150;
  ctx.font = `800 ${size}px ${display}`;
  while (ctx.measureText(title).width > sw - 160 && size > 80) {
    size -= 6;
    ctx.font = `800 ${size}px ${display}`;
  }
  const tw = ctx.measureText(title).width;
  ctx.save();
  ctx.translate(left - 14, y0 + 300);
  ctx.rotate((-2 * Math.PI) / 180);
  ctx.fillStyle = "#f9dc0c";
  ctx.fillRect(0, size * 0.18, tw + 36, size * 0.95);
  ctx.restore();
  ctx.fillStyle = "#17140f";
  ctx.fillText(title, left, y0 + 300 + size * 0.92);

  // цифры — строками, через пунктир
  const minutes = r.clips * MANUAL_MIN;
  const rows: [string, string][] = [
    [String(r.clips), t.clips(r.clips)],
    [minutes >= 60 ? `≈${Math.round(minutes / 60)} ${t.h}` : `≈${minutes} ${t.min}`, t.saved],
    [String(r.videos), t.videos(r.videos)],
  ];
  if (r.cinema > 0) rows.push([String(r.cinema), t.cinema(r.cinema)]);
  // строки делят место между месяцем и пометкой внизу: три — крупнее, четыре — плотнее
  const fy = y0 + sh - 90; // подвал
  const noteY = fy - 135;
  const top = y0 + 560;
  const step = Math.min(250, (noteY - 70 - top) / rows.length);
  const big = rows.length > 3 ? 108 : 128;
  let yy = top;
  for (const [num, label] of rows) {
    const base = yy + big * 0.86;
    ctx.fillStyle = "#17140f";
    ctx.font = `800 ${big}px ${display}`;
    ctx.fillText(num, left, base);
    const bw = ctx.measureText(num).width;
    ctx.fillStyle = "#5c5549";
    ctx.font = `600 44px ${sans}`;
    ctx.fillText(label, left + bw + 30, base - 6);
    ctx.strokeStyle = "rgba(23, 20, 15, 0.22)";
    ctx.lineWidth = 3;
    ctx.setLineDash([14, 12]);
    ctx.beginPath();
    ctx.moveTo(left, yy + step - 26);
    ctx.lineTo(x0 + sw - 72, yy + step - 26);
    ctx.stroke();
    ctx.setLineDash([]);
    yy += step;
  }

  // пометка красной ручкой — над подвалом
  ctx.save();
  ctx.translate(left, noteY);
  ctx.rotate((-3 * Math.PI) / 180);
  ctx.fillStyle = "#b8361a";
  ctx.font = `700 58px ${hand}`;
  ctx.fillText(minutes >= 240 ? t.noteWeekend : t.noteMore, 0, 0);
  ctx.restore();

  // резиновый штамп «Снято!» — в правом верхнем углу, рядом с приветствием
  ctx.save();
  ctx.translate(x0 + sw - 190, y0 + 232);
  ctx.rotate((-12 * Math.PI) / 180);
  ctx.globalAlpha = 0.85;
  ctx.strokeStyle = "#b8361a";
  ctx.lineWidth = 6;
  ctx.strokeRect(-128, -52, 256, 104);
  ctx.lineWidth = 2.5;
  ctx.strokeRect(-117, -41, 234, 82);
  ctx.fillStyle = "#b8361a";
  ctx.font = `800 44px ${display}`;
  ctx.textAlign = "center";
  ctx.fillText(t.stamp, 0, 16);
  ctx.restore();

  // подвал: логотип и адрес
  ctx.fillStyle = "#0b0b0b";
  ctx.beginPath();
  ctx.roundRect(left, fy - 62, 236, 84, 18);
  ctx.fill();
  ctx.font = `800 54px ${display}`;
  ctx.fillStyle = "#f4efe6";
  ctx.fillText("clip", left + 22, fy);
  ctx.fillStyle = "#f9dc0c";
  ctx.fillText("zy", left + 22 + ctx.measureText("clip").width, fy);
  ctx.fillStyle = "#6f675b";
  ctx.font = `500 28px ${mono}`;
  ctx.fillText(window.location.host, left + 260, fy - 10);
  ctx.restore();

  // скотч сверху листа
  ctx.save();
  ctx.translate(W / 2, y0 - 6);
  ctx.rotate((-3 * Math.PI) / 180);
  ctx.fillStyle = "rgba(236, 224, 188, 0.82)";
  ctx.shadowColor = "rgba(60, 40, 10, 0.2)";
  ctx.shadowBlur = 8;
  ctx.fillRect(-120, -30, 240, 60);
  ctx.restore();
  grain(ctx, 2500, "rgba(110, 84, 48, 0.05)");
}

/**
 * «Итоги месяца» в профиле: карточка для сторис (1080×1920) — сколько клипов, сколько часов монтажа сэкономлено.
 * Рисует браузер (canvas): шрифты сайта уже загружены, сервер отдаёт только числа (/api/recap).
 * Скачать — PNG; на телефоне — «Поделиться» сразу в сторис/мессенджер (Web Share с файлом)
 */
export default function MonthRecap() {
  const locale = useLocale();
  const t = profile[locale].recap;
  const [data, setData] = useState<Recap | null>(null);
  const [src, setSrc] = useState("");
  const [canShare, setCanShare] = useState(false);
  const canvas = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/recap", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: Recap | null) => {
        if (alive && d) setData(d);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!data || data.clips < 1) return;
    let alive = true;
    const c = (canvas.current ??= document.createElement("canvas"));
    draw(c, data, locale)
      .then(() => {
        if (!alive) return;
        setSrc(c.toDataURL("image/png"));
        try {
          setCanShare(Boolean(navigator.canShare?.({ files: [new File([new Blob()], "x.png", { type: "image/png" })] })));
        } catch {
          setCanShare(false);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [data, locale]);

  const file = () =>
    new Promise<File | null>((resolve) =>
      canvas.current?.toBlob((b) => resolve(b ? new File([b], `clipzy-${data?.month ?? "recap"}.png`, { type: "image/png" }) : null), "image/png"),
    );

  async function share() {
    const f = await file();
    if (!f) return;
    try {
      await navigator.share({ files: [f], text: t.shareText });
    } catch {
      // закрыли окно «Поделиться» — ничего страшного
    }
  }

  if (!data) return null;
  return (
    <section aria-labelledby="recap-title" className="rounded-sm bg-panel px-6 py-7 shadow-[0_20px_50px_-34px_rgba(60,40,10,0.5)]">
      <h2 id="recap-title" className="text-xl font-bold">
        {t.title}
      </h2>
      {data.clips < 1 ? (
        <p className="mt-2 text-[15px] leading-relaxed text-dim">{t.empty}</p>
      ) : (
        <div className="mt-4 flex flex-wrap items-start gap-6">
          {src ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={src} alt={t.alt} width={180} height={320} className="w-[180px] rotate-[-1.5deg] rounded-sm shadow-[0_14px_28px_-14px_rgba(60,40,10,0.6)]" />
          ) : (
            <div className="h-[320px] w-[180px] animate-pulse rounded-sm bg-raised" aria-hidden="true" />
          )}
          <div className="min-w-0 flex-1 basis-48">
            <p className="text-[15px] leading-relaxed text-dim">{t.lead}</p>
            <div className="mt-4 flex flex-wrap gap-2">
              <a
                href={src || undefined}
                download={`clipzy-${data.month}.png`}
                aria-disabled={!src}
                className="inline-flex h-11 items-center gap-2 rounded-full bg-fg px-5 text-sm font-semibold text-ink aria-disabled:pointer-events-none aria-disabled:opacity-40"
              >
                <Download className="h-4 w-4" aria-hidden="true" /> {t.download}
              </a>
              {canShare && (
                <button
                  type="button"
                  onClick={share}
                  className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-full border border-line-strong px-5 text-sm font-semibold hover:bg-raised"
                >
                  <Share2 className="h-4 w-4" aria-hidden="true" /> {t.share}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
