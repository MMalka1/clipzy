import { headers } from "next/headers";
import { achievementsFull } from "@/lib/achievements";
import { auth, authReady } from "@/lib/auth";

/** Наклейки за достижения: какие открыты у вошедшего (профиль рисует открытые и закрытые). */
export async function GET() {
  await authReady();
  const session = await auth.api.getSession({ headers: await headers() });
  const user = session?.user as { id: string; isAnonymous?: boolean | null } | undefined;
  if (!user || user.isAnonymous) return Response.json({ error: "anon" }, { status: 401 });
  try {
    return Response.json(await achievementsFull(user.id), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error("[achievements]", e instanceof Error ? e.message : e);
    return Response.json({ awards: [], clips: 0, ten: 10 }, { headers: { "Cache-Control": "no-store" } });
  }
}
