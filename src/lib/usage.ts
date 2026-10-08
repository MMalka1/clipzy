import "server-only";
import { ensureTables, localDb, pg } from "./db";
import { type PlanUser, effectivePlan } from "./plan";

/*
 * Расход по тарифу (видео за сутки, минуты за месяц) считает движок, а не сайт. Движок часто спит, и будить его
 * ради цифр в меню — тратить лимит машины, поэтому сайт держит у себя копию: движок присылает снимок
 * на POST /api/engine/usage, а меню и профиль читают его отсюда одним запросом к базе.
 */

/*
 * Лимиты тарифов — копия из движка (keep in sync with engine app.py: GUEST_TOTAL, FREE_PER_DAY, PRO_PER_DAY,
 * MONTH_MINUTES, max_minutes). Источник правды — движок: поменяли там — поменяйте и здесь.
 * Длина видео — из тех же переменных, что сайт передаёт движку в Vercel Sandbox (sandbox-engine.ts); 0 — без ограничений.
 */
const FREE_VIDEO = Number(process.env.CLIPZY_MAX_MINUTES || "20") || null; // гость и Free
const PAID_VIDEO = Number(process.env.CLIPZY_PAID_MAX_MINUTES || "30") || null; // Pro, Studio и создатель
export const LIMITS = {
  guest: { perDay: 1, monthMinutes: null, videoMinutes: FREE_VIDEO }, // одно видео за всё время, а не в сутки
  free: { perDay: 1, monthMinutes: null, videoMinutes: FREE_VIDEO },
  pro: { perDay: 8, monthMinutes: 300, videoMinutes: PAID_VIDEO },
  studio: { perDay: null, monthMinutes: 600, videoMinutes: PAID_VIDEO },
  creator: { perDay: null, monthMinutes: null, videoMinutes: PAID_VIDEO },
} as const satisfies Record<string, { perDay: number | null; monthMinutes: number | null; videoMinutes: number | null }>;
export type LimitPlan = keyof typeof LIMITS;

/** Снимок от движка: месяц по Москве, сколько секунд видео списано в нём, загрузки за 48 ч и когда снимок сделан. */
export type UsageRow = { month: string; seconds: number; uploads: number[]; at: number };

/** Что показываем в меню и профиле. Даты — строками, чтобы сводку можно было отдать в браузер как есть. */
export type UsageSummary = {
  plan: LimitPlan;
  until: string | null; // до какого момента действует тариф; null — Free или без срока (создатель)
  daysLeft: number | null; // сколько дней тарифа осталось (неполный день — как целый)
  videoMaxMinutes: number | null; // самое длинное видео; null — без ограничений
  known: boolean; // движок уже присылал расход этого человека; нет — честно знаем только «с тех пор ничего не списано»
  syncedAt: string | null; // когда движок сделал последний снимок
  day: {
    used: number;
    cap: number | null; // null — без лимита
    scope: "day" | "total"; // у гостя — одно видео за всё время
    freesInHours: number | null; // лимит исчерпан — через сколько часов освободится место (сутки скользящие)
  };
  month: {
    key: string; // текущий месяц по Москве, ГГГГ-ММ
    usedMinutes: number; // с одним знаком после запятой, как у движка
    capMinutes: number | null; // null — минуты не считаются
    resetsAt: string; // ГГГГ-ММ-ДД: 1-е число следующего месяца по Москве
  };
};

const DAY = 86400; // секунд
const MSK = 3 * 3600_000; // Москва — UTC+3 круглый год

/** Календарный месяц по Москве: лимит минут обновляется 1-го числа (как month_key в движке). */
export function moscowMonth(now = Date.now()) {
  const d = new Date(now + MSK);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** 1-е число следующего месяца по Москве, ГГГГ-ММ-ДД (как month_reset в движке). */
export function moscowMonthReset(now = Date.now()) {
  const d = new Date(now + MSK);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
}

/** План для лимитов: guest | free | pro | studio | creator. Истёкший срок — Free, незнакомый план — тоже (как plan_of в движке). */
export function limitPlan(user: PlanUser & { anon?: boolean | null }, now = Date.now()): LimitPlan {
  if (user.anon) return "guest";
  // Срок проверяем на тот же момент now, что и всю сводку (правило — как planExpired в plan.ts)
  const until = user.planUntil ? new Date(user.planUntil).getTime() : NaN;
  const expired = user.plan !== "creator" && Number.isFinite(until) && until <= now;
  const plan = expired ? "free" : effectivePlan({ plan: user.plan });
  return plan === "pro" || plan === "studio" || plan === "creator" ? plan : "free";
}

/** Сводка для меню и профиля из плана пользователя и снимка движка (row = null — снимков ещё не было). */
export function buildUsageSummary(
  user: PlanUser & { anon?: boolean | null },
  row: UsageRow | null,
  now = Date.now(),
): UsageSummary {
  const plan = limitPlan(user, now);
  const lim = LIMITS[plan];
  const nowSec = now / 1000;

  // Срок — только у Pro и Studio; у создателя старый planUntil ничего не значит
  const untilMs = (plan === "pro" || plan === "studio") && user.planUntil ? new Date(user.planUntil).getTime() : NaN;
  const until = Number.isFinite(untilMs) ? new Date(untilMs).toISOString() : null;

  // Гость: одно видео за всё время (в снимке — только последние 48 ч, но гостю больше одного и не дают).
  // Остальные: сутки скользящие — место освобождается через 24 ч после самой ранней загрузки
  const uploads = (row?.uploads ?? []).filter((t) => t <= nowSec + 60);
  const recent = plan === "guest" ? uploads : uploads.filter((t) => nowSec - t < DAY);
  const full = lim.perDay !== null && recent.length >= lim.perDay && plan !== "guest";
  const freesInHours = full ? Math.max(Math.floor((Math.min(...recent) + DAY - nowSec) / 3600) + 1, 1) : null;

  // Снимок прошлого месяца — в этом ещё ничего не списано
  const key = moscowMonth(now);
  const seconds = row && row.month === key ? Math.max(row.seconds, 0) : 0;

  return {
    plan,
    until,
    daysLeft: until ? Math.max(Math.ceil((untilMs - now) / (DAY * 1000)), 0) : null,
    videoMaxMinutes: lim.videoMinutes,
    known: row !== null,
    syncedAt: row ? new Date(row.at * 1000).toISOString() : null,
    day: { used: recent.length, cap: lim.perDay, scope: plan === "guest" ? "total" : "day", freesInHours },
    month: {
      key,
      // Минуты считаются только в Pro и Studio
      usedMinutes: lim.monthMinutes === null ? 0 : Math.round(seconds / 6) / 10,
      capMinutes: lim.monthMinutes,
      resetsAt: moscowMonthReset(now),
    },
  };
}

/* ——— Копия расхода в базе ——— */
const MIRROR = {
  pg: [
    `create table if not exists usage_mirror (user_id text primary key, month text not null, seconds double precision not null,
      uploads text not null, at double precision not null, updated_at timestamptz not null default now())`,
  ],
  sqlite: [
    `create table if not exists usage_mirror (user_id text primary key, month text not null, seconds real not null,
      uploads text not null, at real not null, updated_at text not null)`,
  ],
};

// Снимок старее сохранённого (движок прислал с опозданием или повторил) ничего не перезаписывает
const UPSERT = `insert into usage_mirror (user_id, month, seconds, uploads, at, updated_at) values (%1, %2, %3, %4, %5, %6)
  on conflict (user_id) do update set month = excluded.month, seconds = excluded.seconds, uploads = excluded.uploads,
    at = excluded.at, updated_at = excluded.updated_at
  where usage_mirror.at < excluded.at`;

/** Сохранить снимок движка. false — у нас уже есть такой же или более свежий. */
export async function saveUsage(userId: string, row: UsageRow): Promise<boolean> {
  await ensureTables("usage_mirror", MIRROR);
  const uploads = JSON.stringify(row.uploads);
  if (pg) {
    const q = UPSERT.replace(/%(\d)/g, "$$$1").replace("$6", "now()");
    const r = await pg.query(q, [userId, row.month, row.seconds, uploads, row.at]);
    return (r.rowCount ?? 0) > 0;
  }
  const r = localDb()
    .prepare(UPSERT.replace(/%\d/g, "?"))
    .run(userId, row.month, row.seconds, uploads, row.at, new Date().toISOString());
  return Number(r.changes) > 0;
}

/** Последний снимок расхода или null, если движок про этого человека ещё ничего не присылал. */
export async function getUsage(userId: string): Promise<UsageRow | null> {
  await ensureTables("usage_mirror", MIRROR);
  const q = "select month, seconds, uploads, at from usage_mirror where user_id = %1";
  const x = (
    pg ? (await pg.query(q.replace("%1", "$1"), [userId])).rows[0] : localDb().prepare(q.replace("%1", "?")).get(userId)
  ) as Record<string, unknown> | undefined;
  if (!x) return null;
  let uploads: number[] = [];
  try {
    const list = JSON.parse(String(x.uploads));
    if (Array.isArray(list)) uploads = list.filter((t): t is number => typeof t === "number" && Number.isFinite(t));
  } catch {
    // битая строка — считаем, что загрузок не было
  }
  return { month: String(x.month), seconds: Number(x.seconds) || 0, uploads, at: Number(x.at) || 0 };
}

/** Сводка для вошедшего пользователя: одно чтение из базы; база недоступна — без расхода, но с лимитами тарифа. */
export async function usageFor(user: PlanUser & { id: string; isAnonymous?: boolean | null }): Promise<UsageSummary> {
  const row = await getUsage(user.id).catch((e) => {
    console.error("[usage] не удалось прочитать расход:", e instanceof Error ? e.message : e);
    return null;
  });
  return buildUsageSummary({ plan: user.plan, planUntil: user.planUntil, anon: user.isAnonymous }, row);
}
