import { hit } from "@/lib/db";
import { runReminders } from "@/lib/notify";
import { cleanupShares } from "@/lib/share";

/**
 * Рассылка напоминаний раз в день — Vercel Cron (vercel.json). С CRON_SECRET в Vercel платформа присылает его
 * в Authorization, и чужой запрос не пройдёт. Без секрета пускаем, но не чаще раза в 10 минут: каждое письмо
 * и так уходит один раз (mail_log), лишний запуск ничего не повторит
 */
export const maxDuration = 300;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret) {
    if (request.headers.get("authorization") !== `Bearer ${secret}`) return new Response(null, { status: 401 });
  } else if (!(await hit("cron:mail", 1, 600))) {
    return Response.json({ skipped: "too often" }, { status: 429 });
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
