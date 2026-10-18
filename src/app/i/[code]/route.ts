import { INVITE_COOKIE, SRC_COOKIE, normalizeInvite, readCookie } from "@/lib/attribution";

/**
 * Ссылка-приглашение друга: /i/<код>. Запоминаем код в cookie на 30 дней (его прочитает регистрация, см. auth.ts)
 * и уводим на главную — там баннер «вас пригласили». Источник для /admin — «ref:invite», если других меток ещё не было
 */
export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
  const code = normalizeInvite((await params).code);
  const res = new Response(null, { status: 307, headers: { Location: new URL("/", request.url).toString() } });
  if (!code) return res;
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  res.headers.append("Set-Cookie", `${INVITE_COOKIE}=${code}; Path=/; Max-Age=${30 * 86400}; SameSite=Lax${secure}`);
  if (!readCookie(request.headers.get("cookie"), SRC_COOKIE)) {
    const src = encodeURIComponent(JSON.stringify({ ref: "invite" }));
    res.headers.append("Set-Cookie", `${SRC_COOKIE}=${src}; Path=/; Max-Age=${90 * 86400}; SameSite=Lax${secure}`);
  }
  return res;
}
