import { headers } from "next/headers";
import { auth, authReady } from "@/lib/auth";
import { eventCounts } from "@/lib/db";

/**
 * Итоги месяца для карточки в профиле (MonthRecap.tsx): сколько клипов собрано, видео загружено, роликов в «Кино» —
 * с 1-го числа текущего месяца по Москве. Картинку рисует браузер — сервер отдаёт только числа
 */
export async function GET() {
  await authReady();
  const session = await auth.api.getSession({ headers: await headers() });
  const user = session?.user as { id: string; name?: string; isAnonymous?: boolean | null } | undefined;
  if (!user || user.isAnonymous) return Response.json({ error: "anon" }, { status: 401 });
  // Начало месяца по Москве (UTC+3, без перехода на летнее время)
  const msk = new Date(Date.now() + 3 * 3600_000);
  const since = new Date(Date.UTC(msk.getUTCFullYear(), msk.getUTCMonth(), 1, -3));
  const month = `${msk.getUTCFullYear()}-${String(msk.getUTCMonth() + 1).padStart(2, "0")}`;
  try {
    const n = await eventCounts(user.id, ["export", "processed", "cinema"], since);
    return Response.json(
      { month, clips: n.export ?? 0, videos: n.processed ?? 0, cinema: n.cinema ?? 0, name: user.name ?? "" },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    console.error("[recap]", e instanceof Error ? e.message : e);
    return Response.json({ month, clips: 0, videos: 0, cinema: 0, name: user.name ?? "" }, { headers: { "Cache-Control": "no-store" } });
  }
}
