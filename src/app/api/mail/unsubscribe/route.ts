import { setMailOptOut } from "@/lib/db";
import { unsubscribeOk } from "@/lib/notify";

/**
 * Отписка в один клик из самой почты (RFC 8058): почтовик шлёт POST «List-Unsubscribe=One-Click» на ссылку
 * из заголовка List-Unsubscribe. Ссылка в письме ведёт на страницу /unsubscribe — там то же самое кнопкой
 */
export async function POST(request: Request) {
  const q = new URL(request.url).searchParams;
  const u = q.get("u");
  if (!unsubscribeOk(u, q.get("t"))) return new Response(null, { status: 400 });
  await setMailOptOut(u, true);
  return new Response(null, { status: 200 });
}
