import { headers } from "next/headers";
import { auth, authReady } from "@/lib/auth";
import { clientIp, hit } from "@/lib/db";
import { inviteInfo, myInvite } from "@/lib/invite";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * ?code=… — для баннера: чей это код (имя пригласившего), лимит — чтобы коды не перебирали.
 * Без кода — для профиля: можно ли приглашать (только после оплаты), своя ссылка, использована ли.
 */
export async function GET(request: Request) {
  const h = await headers();
  const code = new URL(request.url).searchParams.get("code");
  if (code !== null) {
    if (!(await hit(`invite-info:${clientIp(h)}`, 30, 600))) return Response.json({ valid: false }, { status: 429, headers: NO_STORE });
    const who = await inviteInfo(code);
    return Response.json(who ? { valid: true, name: who.name } : { valid: false }, { headers: NO_STORE });
  }
  await authReady();
  const session = await auth.api.getSession({ headers: h });
  const user = session?.user as { id: string; isAnonymous?: boolean | null; plan?: string } | undefined;
  if (!user || user.isAnonymous) return Response.json({ error: "anon" }, { status: 401, headers: NO_STORE });
  try {
    return Response.json(await myInvite(user.id, user.plan), { headers: NO_STORE });
  } catch (e) {
    console.error("[invite] ссылка не выдана:", e instanceof Error ? e.message : e);
    return Response.json({ error: "failed" }, { status: 500, headers: NO_STORE });
  }
}
