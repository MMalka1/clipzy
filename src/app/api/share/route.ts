import { headers } from "next/headers";
import { auth, authReady } from "@/lib/auth";
import { SHARE_ID, finishShare, shareEnabled, startShare } from "@/lib/share";

const NO_STORE = { "Cache-Control": "no-store" };

async function member() {
  await authReady();
  const session = await auth.api.getSession({ headers: await headers() });
  const user = session?.user as { id: string; isAnonymous?: boolean | null } | undefined;
  return user && !user.isAnonymous ? user : null;
}

/** Можно ли делиться ссылками (хранилище подключено и человек вошёл) — кнопку в окне экспорта показываем по этому. */
export async function GET() {
  return Response.json({ enabled: shareEnabled() && Boolean(await member()) }, { headers: NO_STORE });
}

/**
 * POST {title} — занять ссылку (вернёт id, дальше браузер грузит файлы);
 * POST {id, video, poster, width, height} — файлы загружены: проверить и открыть ссылку (вернёт url)
 */
export async function POST(request: Request) {
  if (!shareEnabled()) return Response.json({ error: "disabled" }, { status: 404, headers: NO_STORE });
  const user = await member();
  if (!user) return Response.json({ error: "anon" }, { status: 401, headers: NO_STORE });
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return Response.json({ error: "bad request" }, { status: 400, headers: NO_STORE });
  try {
    if (typeof body.id === "string") {
      if (!SHARE_ID.test(body.id)) return Response.json({ error: "bad id" }, { status: 400, headers: NO_STORE });
      const url = await finishShare(body.id, user.id, body);
      return url ? Response.json({ url }, { headers: NO_STORE }) : Response.json({ error: "not found" }, { status: 400, headers: NO_STORE });
    }
    const id = await startShare(user.id, typeof body.title === "string" ? body.title : "");
    return id ? Response.json({ id }, { headers: NO_STORE }) : Response.json({ error: "tooMany" }, { status: 429, headers: NO_STORE });
  } catch (e) {
    console.error("[share]", e instanceof Error ? e.message : e);
    return Response.json({ error: "failed" }, { status: 500, headers: NO_STORE });
  }
}
