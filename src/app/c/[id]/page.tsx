import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { after } from "next/server";
import { ArrowRight } from "lucide-react";
import { PAPER_VIEWPORT } from "@/app/paper-viewport";
import { Note } from "@/components/Hand";
import LangSwitch from "@/components/LangSwitch";
import LegalLinks from "@/components/LegalLinks";
import Logo from "@/components/Logo";
import Marked from "@/components/Marked";
import share from "@/i18n/dict/share";
import { getLocale } from "@/i18n/server";
import { type ShareLink, countShareView, getShare } from "@/lib/db";
import { SHARE_ID } from "@/lib/share";

export const viewport = PAPER_VIEWPORT;

type Params = { params: Promise<{ id: string }> };

/** Ссылка жива: файлы загружены и срок не вышел */
async function live(id: string): Promise<ShareLink | null> {
  if (!SHARE_ID.test(id)) return null;
  const s = await getShare(id);
  if (!s || s.status !== "ready" || !s.videoUrl || (s.expiresAt && s.expiresAt.getTime() < Date.now())) return null;
  return s;
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const t = share[await getLocale()];
  const s = await live((await params).id);
  if (!s) return { title: "Clipzy", robots: { index: false } };
  const title = t.metaTitle(s.title);
  return {
    title,
    description: t.ogDescription,
    robots: { index: false, follow: false }, // клипы людей — не для поисковиков
    openGraph: {
      type: "video.other",
      title,
      description: t.ogDescription,
      images: s.posterUrl ? [{ url: s.posterUrl, width: 540, height: Math.round((540 * (s.height ?? 1920)) / (s.width ?? 1080)) }] : [],
      videos: [{ url: s.videoUrl!, type: "video/mp4", width: s.width ?? 1080, height: s.height ?? 1920 }],
    },
    twitter: { card: "summary_large_image", title, description: t.ogDescription },
  };
}

/**
 * Страница клипа, которым поделились: ролик в белой фото-рамке под скотчем на бумажном столе, подпись ручкой,
 * штамп «Сделано в Clipzy» и кнопка «Нарезать своё видео» (с метками share — видно в /admin, сколько людей пришло)
 */
export default async function SharedClip({ params }: Params) {
  const { id } = await params;
  const s = await live(id);
  if (!s) notFound();
  const t = share[await getLocale()];
  after(() => countShareView(id).catch(() => {}));
  const w = s.width ?? 1080;
  const h = s.height ?? 1920;
  const tall = h > w;

  return (
    <main className="paper flex min-h-dvh flex-col">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between px-5 py-5">
        <Logo />
        <LangSwitch />
      </header>
      <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col items-center gap-10 px-5 pb-14 pt-4 md:flex-row md:justify-center md:gap-16">
        <figure className="relative rotate-[-1.2deg]">
          <div className="photo relative">
            <span className="tape -top-3 left-1/2 -ml-12 -rotate-3" aria-hidden="true" />
            <video
              src={s.videoUrl!}
              poster={s.posterUrl ?? undefined}
              controls
              playsInline
              preload="metadata"
              className={`block rounded-[2px] bg-black ${tall ? "h-[min(62vh,640px)] w-auto sm:h-[min(72vh,640px)]" : "w-[min(86vw,560px)]"}`}
              style={{ aspectRatio: `${w} / ${h}` }}
            />
          </div>
          <figcaption className="mt-4 max-w-[min(86vw,360px)] text-center">
            {s.title ? <Note className="text-[24px]">{s.title}</Note> : <Note className="text-[22px]">{t.note}</Note>}
          </figcaption>
        </figure>

        <div className="max-w-sm text-center md:text-left">
          <span className="pg-stamp pg-stamp-pen max-sm:scale-[0.8]" aria-hidden="true">
            <b>{t.stamp}</b>
            <small>{t.stampSmall}</small>
          </span>
          <h1 className="mt-7 text-[30px] font-extrabold leading-tight tracking-[-0.03em] sm:text-[36px]">
            <Marked text={t.title} mark={t.mark} />
          </h1>
          <p className="mt-3 text-[16px] leading-relaxed text-dim">{t.text}</p>
          <Link
            href={`/?utm_source=share&utm_medium=clip&utm_campaign=${id}`}
            className="mt-6 inline-flex h-12 items-center gap-2 rounded-full bg-fg px-6 font-semibold text-ink transition-transform hover:-rotate-1"
          >
            {t.cta} <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
          <p className="mt-3 text-sm text-faint">{t.free}</p>
        </div>
      </div>
      <LegalLinks className="px-5 pb-8" />
    </main>
  );
}
