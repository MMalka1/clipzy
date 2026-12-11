import { timingSafeEqual } from "node:crypto";
import { runReminders } from "@/lib/notify";
import { cleanupShares } from "@/lib/share";

/**
 * Рассылка напоминаний раз в день — Vercel Cron (vercel.json).
 * Vercel передаёт настроенный CRON_SECRET в заголовке Authorization.
 */
export const maxDuration = 300;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret?.trim()) return new Response(null, { status: 503 });
  const expected = Buffer.from(`Bearer ${secret}`);
  const provided = Buffer.from(request.headers.get("authorization") ?? "");
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    return new Response(null, { status: 401 });
  }
  try {
    const sent = await runReminders();
    // заодно — уборка просроченных ссылок на клипы (и их файлов в Blob)
    const cleaned = await cleanupShares().catch((e) => {
      console.error("[cron] уборка ссылок упала:", e instanceof Error ? e.message : e);
      return 0;
    });
    console.info("[cron] напоминания:", JSON.stringify(sent), "| ссылок удалено:", cleaned);
    return Response.json({ ok: true, sent, cleaned });
  } catch (e) {
    console.error("[cron] рассылка упала:", e instanceof Error ? e.message : e);
    return Response.json({ ok: false }, { status: 500 });
  }
}
