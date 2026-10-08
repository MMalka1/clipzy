import { headers } from "next/headers";
import { auth, authReady } from "@/lib/auth";
import { usageFor } from "@/lib/usage";

/**
 * Тариф и расход вошедшего пользователя — для карточки при наведении на аватарку в шапке.
 * Дёшево: одно чтение копии расхода из базы, движок не трогаем (он может спать).
 */
export async function GET() {
  await authReady();
  const session = await auth.api.getSession({ headers: await headers() });
  const user = session?.user as
    | { id: string; isAnonymous?: boolean | null; plan?: string; planUntil?: Date | string | null }
    | undefined;
  if (!user || user.isAnonymous) return Response.json({ error: "Нужно войти" }, { status: 401 });
  return Response.json(await usageFor(user), { headers: { "Cache-Control": "no-store" } });
}
