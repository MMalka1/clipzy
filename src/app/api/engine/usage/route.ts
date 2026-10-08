import { timingSafeEqual } from "node:crypto";
import { type UsageRow, saveUsage } from "@/lib/usage";

/**
 * Движок присылает снимок расхода пользователя (видео за 48 ч, минуты за месяц) — сайт хранит копию,
 * чтобы меню и профиль показывали лимиты, не будя движок. Пускаем только с общим ключом ENGINE_SECRET.
 *
 * Заголовок X-Engine-Secret; тело:
 *   {"uid": "<id из Better Auth>", "month": "ГГГГ-ММ" (по Москве), "seconds": <списано в этом месяце, с>,
 *    "uploads": [<unix-секунды принятых загрузок за последние 48 ч>], "at": <unix-секунды снимка>}
 * Ответ 204 — принято (снимок старее сохранённого тихо пропускаем); 400 — тело не то; 401 — ключ не тот.
 */
const MAX_BODY = 16 * 1024; // 200 отметок времени — это ~3 КБ
const MAX_UPLOADS = 200;
const KEEP = 2 * 86400; // загрузки старше 48 ч от снимка не нужны: лимит — за сутки
const SKEW = 300; // часы движка и сайта могут расходиться на пару минут

let warned = false;

/** Ключ сравниваем за постоянное время; без ENGINE_SECRET на сайте не пускаем никого. */
function authentic(h: Headers) {
  const expected = process.env.ENGINE_SECRET;
  if (!expected) {
    if (!warned) console.error("[usage] ENGINE_SECRET не задан — снимки движка не принимаем");
    warned = true;
    return false;
  }
  const got = Buffer.from(h.get("x-engine-secret") ?? "");
  const want = Buffer.from(expected);
  return got.length === want.length && timingSafeEqual(got, want);
}

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Проверка тела. Строка — какое поле не так (уходит в ответ, без значений из тела). */
function parse(body: unknown): { uid: string; row: UsageRow } | string {
  if (!body || typeof body !== "object" || Array.isArray(body)) return "body";
  const b = body as Record<string, unknown>;
  if (typeof b.uid !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(b.uid)) return "uid";
  if (typeof b.month !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(b.month)) return "month";
  const now = Date.now() / 1000;
  // Снимок «из будущего» навсегда заблокировал бы следующие (берём только более свежие) — не принимаем
  if (!isNum(b.at) || b.at < 1_500_000_000 || b.at > now + SKEW) return "at";
  // Больше 31 суток видео за месяц не бывает
  if (!isNum(b.seconds) || b.seconds < 0 || b.seconds > 31 * 86400) return "seconds";
  if (!Array.isArray(b.uploads) || b.uploads.length > MAX_UPLOADS) return "uploads";
  if (!b.uploads.every((t) => isNum(t) && t >= 1_500_000_000 && t <= (b.at as number) + SKEW)) return "uploads";
  const at = b.at;
  const uploads = (b.uploads as number[]).filter((t) => t > at - KEEP).sort((x, y) => x - y);
  return { uid: b.uid, row: { month: b.month, seconds: b.seconds, uploads, at } };
}

export async function POST(request: Request) {
  if (!authentic(request.headers)) return Response.json({ error: "unauthorized" }, { status: 401 });
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_BODY) return Response.json({ error: "too large" }, { status: 413 });
  const text = await request.text();
  if (text.length > MAX_BODY) return Response.json({ error: "too large" }, { status: 413 });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return Response.json({ error: "bad json" }, { status: 400 });
  }
  const parsed = parse(body);
  if (typeof parsed === "string") return Response.json({ error: `bad ${parsed}` }, { status: 400 });
  try {
    await saveUsage(parsed.uid, parsed.row);
  } catch (e) {
    console.error("[usage] не удалось сохранить снимок:", e instanceof Error ? e.message : e);
    return Response.json({ error: "db" }, { status: 503 });
  }
  return new Response(null, { status: 204 });
}
