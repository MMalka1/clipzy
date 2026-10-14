import { headers } from "next/headers";
import { auth, authReady } from "@/lib/auth";
import { clientIp, hit } from "@/lib/db";
import { deleteProjectState, readProjectState, writeProjectState } from "@/lib/project-state";

/*
 * Сохранённые правки проекта в редакторе (src/lib/project-save.ts): GET — открыть, PUT — сохранить, DELETE —
 * проект удалили. Только свои: ключ — пользователь из сессии (гость тоже) и id проекта движка
 */

const ID = /^[0-9a-f]{12}$/; // id проекта на движке — 12 шестнадцатеричных символов
// Правки субтитров хранятся разницей (неизменённая фраза — одно число): у обычного проекта это килобайты.
// Полмегабайта — с запасом даже на переписанную вручную расшифровку часового видео
const MAX_BYTES = 512 * 1024;
const NO_STORE = { "Cache-Control": "no-store" };

async function who(): Promise<{ id: string; guest: boolean } | null> {
  await authReady();
  const session = await auth.api.getSession({ headers: await headers() });
  const user = session?.user as { id: string; isAnonymous?: boolean | null } | undefined;
  return user ? { id: user.id, guest: Boolean(user.isAnonymous) } : null;
}

/** Тело не больше max байт — читаем потоком и бросаем на превышении (заголовку длины не верим: его может не быть) */
async function readCapped(request: Request, max: number): Promise<string | null> {
  if (Number(request.headers.get("content-length") ?? 0) > max) return null;
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

const json = (body: string, status = 200) =>
  new Response(body, { status, headers: { "Content-Type": "application/json", ...NO_STORE } });

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Ctx) {
  const { id } = await params;
  if (!ID.test(id)) return Response.json({ error: "Неверный проект" }, { status: 400 });
  const user = await who();
  if (!user) return Response.json({ error: "Нужно войти" }, { status: 401 });
  const row = await readProjectState(user.id, id);
  // state уже JSON (записывали сами) — отдаём как есть, без лишнего разбора
  return json(row ? `{"rev":${row.rev},"state":${row.state}}` : `{"rev":0,"state":null}`);
}

/** Тело: { base, state } — base: версия, с которой работал редактор (0 — правок ещё не было). 409 — конфликт */
export async function PUT(request: Request, { params }: Ctx) {
  const { id } = await params;
  if (!ID.test(id)) return Response.json({ error: "Неверный проект" }, { status: 400 });
  const h = await headers();
  const user = await who();
  if (!user) return Response.json({ error: "Нужно войти" }, { status: 401 });
  // Редактор сохраняет не чаще раза в полторы секунды; запас — на несколько вкладок
  if (!(await hit(`project:u:${user.id}`, 120, 60)) || !(await hit(`project:ip:${clientIp(h)}`, 400, 60))) {
    return Response.json({ error: "Слишком часто" }, { status: 429 });
  }
  const text = await readCapped(request, MAX_BYTES);
  if (text == null) return Response.json({ error: "Слишком большой проект" }, { status: 413 });
  let state = "";
  let base = NaN;
  try {
    const body = JSON.parse(text) as { base?: unknown; state?: { v?: unknown } | null };
    base = Number(body?.base);
    // Пересобираем строку сами: в базу попадает только разобранный JSON (и слишком глубокий не пройдёт)
    if (body?.state && typeof body.state === "object" && body.state.v === 1) state = JSON.stringify(body.state);
  } catch {
    // ниже — 400
  }
  if (!state || !Number.isInteger(base) || base < 0) return Response.json({ error: "Неверные правки" }, { status: 400 });
  try {
    const r = await writeProjectState(user.id, id, state, base, user.guest);
    if (r.ok) return json(`{"rev":${r.rev}}`);
    // Конфликт: на сервере другая версия — отдаём её, редактор спросит человека
    return json(r.current ? `{"rev":${r.current.rev},"state":${r.current.state}}` : `{"rev":0,"state":null}`, 409);
  } catch (e) {
    console.error("[project] не удалось сохранить:", e instanceof Error ? e.message : e);
    return Response.json({ error: "Не удалось сохранить" }, { status: 500 });
  }
}

export async function DELETE(_request: Request, { params }: Ctx) {
  const { id } = await params;
  if (!ID.test(id)) return Response.json({ error: "Неверный проект" }, { status: 400 });
  const user = await who();
  if (!user) return Response.json({ error: "Нужно войти" }, { status: 401 });
  await deleteProjectState(user.id, id);
  return Response.json({ ok: true }, { headers: NO_STORE });
}
