import "server-only";
import { randomInt } from "node:crypto";
import { del, head, list } from "@vercel/blob";
import { createShare, deleteShare, getShare, hit, readyShare, staleShares } from "./db";
import { SITE_URL } from "./support";

/**
 * Ссылки на клипы: /c/<id> — страница с плеером и «Сделано в Clipzy». Сам ролик и обложку браузер грузит прямо
 * в Vercel Blob (клиентская загрузка: тело не идёт через функцию сайта — у неё предел 4,5 МБ), путь — share/<id>/…
 * с случайным хвостом. Шаги: занять id (pending) → загрузить файлы (токен выдаёт /api/share/upload, только хозяину
 * этого id) → отметить готовой (проверяем, что файлы правда лежат под share/<id>/). Ссылка живёт SHARE_DAYS;
 * просроченные и брошенные чистит ежедневный крон. Нет BLOB_READ_WRITE_TOKEN (хранилище не подключено) —
 * функция выключена, кнопки нет
 */
export const SHARE_DAYS = 30;
export const SHARES_PER_DAY = 20;
export const VIDEO_MAX = 120 * 1024 * 1024;
export const POSTER_MAX = 3 * 1024 * 1024;
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
export const SHARE_ID = /^[a-z2-9]{8}$/;

export const shareEnabled = () => Boolean(process.env.BLOB_READ_WRITE_TOKEN);
export const shareUrl = (id: string) => `${SITE_URL}/c/${id}`;
const newId = () => Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");

/** Занять id под новую ссылку. null — лимит на сегодня. */
export async function startShare(userId: string, title: string): Promise<string | null> {
  if (!(await hit(`share:${userId}`, SHARES_PER_DAY, 86400))) return null;
  for (let i = 0; i < 5; i++) {
    const id = newId();
    if (await getShare(id)) continue;
    await createShare(id, userId, title.trim().slice(0, 120));
    return id;
  }
  throw new Error("share: не нашли свободный id");
}

/** Путь загрузки: share/<id>/clip.mp4 или share/<id>/poster.jpg (Blob добавит случайный хвост). */
export function parseSharePath(pathname: string): { id: string; kind: "clip" | "poster" } | null {
  const m = /^share\/([a-z2-9]{8})\/(clip\.mp4|poster\.jpg)$/.exec(pathname);
  return m ? { id: m[1], kind: m[2] === "clip.mp4" ? "clip" : "poster" } : null;
}

/** Файл из нашего хранилища и под share/<id>/ — иначе null. */
async function ownBlob(url: unknown, id: string, max: number) {
  if (typeof url !== "string" || !/^https:\/\/[a-z0-9]+\.public\.blob\.vercel-storage\.com\//.test(url)) return null;
  try {
    const h = await head(url);
    return h.pathname.startsWith(`share/${id}/`) && h.size <= max ? h : null;
  } catch {
    return null;
  }
}

/** Файлы загружены — проверяем и открываем ссылку. */
export async function finishShare(id: string, userId: string, body: { video?: unknown; poster?: unknown; width?: unknown; height?: unknown }) {
  const s = await getShare(id);
  if (!s || s.userId !== userId || s.status !== "pending") return null;
  const video = await ownBlob(body.video, id, VIDEO_MAX);
  if (!video || !video.contentType.startsWith("video/")) return null;
  const poster = body.poster ? await ownBlob(body.poster, id, POSTER_MAX) : null;
  const dim = (v: unknown) => (typeof v === "number" && v > 0 && v < 10000 ? Math.round(v) : 0);
  await readyShare(id, {
    videoUrl: video.url,
    posterUrl: poster?.url ?? null,
    width: dim(body.width) || 1080,
    height: dim(body.height) || 1920,
    expiresAt: new Date(Date.now() + SHARE_DAYS * 86400_000),
  });
  return shareUrl(id);
}

/** Ежедневная уборка: просроченные ссылки и брошенные загрузки — вместе с файлами в Blob. */
export async function cleanupShares(): Promise<number> {
  if (!shareEnabled()) return 0;
  let n = 0;
  for (const s of await staleShares()) {
    try {
      const { blobs } = await list({ prefix: `share/${s.id}/` });
      const urls = [...new Set([...blobs.map((b) => b.url), s.videoUrl, s.posterUrl].filter(Boolean) as string[])];
      if (urls.length) await del(urls);
      await deleteShare(s.id);
      n++;
    } catch (e) {
      console.error(`[share] не удалили ${s.id}:`, e instanceof Error ? e.message : e);
    }
  }
  return n;
}
