import "server-only";
import { existsSync, mkdirSync, readFileSync, renameSync } from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { Pool } from "pg";

/**
 * Где живут аккаунты и лист ожидания.
 * На сервере (Vercel и т.п.) — Postgres из DATABASE_URL: файлы там стираются при каждом запуске.
 * Локально — файл SQLite в data/ (встроен в Node, ничего ставить не нужно).
 */
export const pg = process.env.DATABASE_URL ? new Pool({ connectionString: process.env.DATABASE_URL, max: 5 }) : null;
// Neon закрывает простаивающие соединения — без обработчика это роняет функцию
pg?.on("error", (e) => console.error("[db] соединение с базой оборвалось:", e.message));

let sqlite: DatabaseSync | null = null;
// Работающий сайт на Vercel (не сборка): там файлы не сохраняются, SQLite нельзя
const onVercelRuntime = Boolean(process.env.VERCEL) && process.env.NEXT_PHASE !== "phase-production-build";

export function localDb(): DatabaseSync {
  if (onVercelRuntime) {
    throw new Error("DATABASE_URL не задан: подключите Neon (Storage → Neon) и сделайте Redeploy");
  }
  if (!sqlite) {
    // node:sqlite грузим только локально — на сервере с Postgres он не нужен
    const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
    const dir = path.join(process.cwd(), "data");
    mkdirSync(dir, { recursive: true });
    sqlite = new DatabaseSync(path.join(dir, "auth.db"));
  }
  return sqlite;
}

/** База для Better Auth. На Vercel без DATABASE_URL — понятная ошибка в логах вместо падения на записи в файл. */
export const authDatabase = pg ?? (onVercelRuntime ? missingDatabase() : localDb());

function missingDatabase(): never {
  throw new Error("DATABASE_URL не задан: подключите Neon (Storage → Neon) и сделайте Redeploy");
}

/** Лист ожидания. added=false — адрес уже был в списке. */
export async function addToWaitlist(email: string): Promise<{ added: boolean }> {
  if (pg) {
    await pg.query("create table if not exists waitlist (email text primary key, created_at timestamptz not null default now())");
    const r = await pg.query("insert into waitlist (email) values ($1) on conflict do nothing", [email]);
    return { added: (r.rowCount ?? 0) > 0 };
  }
  const db = localDb();
  db.exec("create table if not exists waitlist (email text primary key, created_at text not null)");
  importOldWaitlist(db);
  const r = db.prepare("insert or ignore into waitlist (email, created_at) values (?, ?)").run(email, new Date().toISOString());
  return { added: Number(r.changes) > 0 };
}

/** Раньше лист ожидания лежал в data/waitlist.json — переносим один раз в таблицу. */
function importOldWaitlist(db: DatabaseSync) {
  const file = path.join(process.cwd(), "data", "waitlist.json");
  if (!existsSync(file)) return;
  try {
    const list = JSON.parse(readFileSync(file, "utf8")) as { email: string; createdAt: string }[];
    const ins = db.prepare("insert or ignore into waitlist (email, created_at) values (?, ?)");
    for (const e of list) ins.run(e.email, e.createdAt);
    renameSync(file, file + ".imported");
  } catch {
    // битый файл не мешает записи новых адресов
  }
}

/*
 * Перенос проектов гостя в аккаунт, когда движок спал (Vercel Sandbox): запоминаем пару «гость → аккаунт»
 * и переносим, как только движок проснётся.
 */
export async function queueGuestMove(from: string, to: string) {
  if (pg) {
    await pg.query("create table if not exists guest_moves (from_id text primary key, to_id text not null, created_at timestamptz not null default now())");
    await pg.query("insert into guest_moves (from_id, to_id) values ($1, $2) on conflict (from_id) do update set to_id = excluded.to_id", [from, to]);
    return;
  }
  const db = localDb();
  db.exec("create table if not exists guest_moves (from_id text primary key, to_id text not null, created_at text not null)");
  db.prepare("insert or replace into guest_moves (from_id, to_id, created_at) values (?, ?, ?)").run(from, to, new Date().toISOString());
}

export async function pendingGuestMoves(): Promise<{ from: string; to: string }[]> {
  if (pg) {
    const r = await pg.query("select from_id, to_id from guest_moves limit 50").catch(() => ({ rows: [] }));
    return r.rows.map((x: { from_id: string; to_id: string }) => ({ from: x.from_id, to: x.to_id }));
  }
  const db = localDb();
  db.exec("create table if not exists guest_moves (from_id text primary key, to_id text not null, created_at text not null)");
  return (db.prepare("select from_id, to_id from guest_moves limit 50").all() as { from_id: string; to_id: string }[]).map((x) => ({
    from: x.from_id,
    to: x.to_id,
  }));
}

export async function dropGuestMove(from: string) {
  if (pg) await pg.query("delete from guest_moves where from_id = $1", [from]);
  else localDb().prepare("delete from guest_moves where from_id = ?").run(from);
}

/* ——— Обращения в поддержку (страница /support) ——— */
export type Ticket = {
  id: number;
  email: string;
  topic: string;
  message: string;
  userId: string | null;
  status: "open" | "closed";
  createdAt: string;
};

const TICKETS_PG = `create table if not exists support_tickets (
  id serial primary key, email text not null, topic text not null, message text not null,
  user_id text, ip text, status text not null default 'open', created_at timestamptz not null default now())`;
const TICKETS_SQLITE = `create table if not exists support_tickets (
  id integer primary key autoincrement, email text not null, topic text not null, message text not null,
  user_id text, ip text, status text not null default 'open', created_at text not null)`;

/** Новое обращение. Возвращает номер или null, если с этого адреса за час их уже слишком много. */
export async function createTicket(t: { email: string; topic: string; message: string; userId: string | null; ip: string }) {
  if (pg) {
    await pg.query(TICKETS_PG);
    const recent = await pg.query("select count(*)::int as n from support_tickets where ip = $1 and created_at > now() - interval '1 hour'", [t.ip]);
    if (recent.rows[0].n >= 5) return null;
    const r = await pg.query(
      "insert into support_tickets (email, topic, message, user_id, ip) values ($1, $2, $3, $4, $5) returning id",
      [t.email, t.topic, t.message, t.userId, t.ip],
    );
    return r.rows[0].id as number;
  }
  const db = localDb();
  db.exec(TICKETS_SQLITE);
  const hourAgo = new Date(Date.now() - 3600_000).toISOString();
  const n = db.prepare("select count(*) as n from support_tickets where ip = ? and created_at > ?").get(t.ip, hourAgo) as { n: number };
  if (n.n >= 5) return null;
  const r = db
    .prepare("insert into support_tickets (email, topic, message, user_id, ip, created_at) values (?, ?, ?, ?, ?, ?)")
    .run(t.email, t.topic, t.message, t.userId, t.ip, new Date().toISOString());
  return Number(r.lastInsertRowid);
}

export async function listTickets(): Promise<Ticket[]> {
  const map = (x: Record<string, unknown>): Ticket => ({
    id: Number(x.id),
    email: String(x.email),
    topic: String(x.topic),
    message: String(x.message),
    userId: (x.user_id as string | null) ?? null,
    status: x.status === "closed" ? "closed" : "open",
    createdAt: x.created_at instanceof Date ? x.created_at.toISOString() : String(x.created_at),
  });
  if (pg) {
    await pg.query(TICKETS_PG);
    const r = await pg.query("select * from support_tickets order by (status = 'open') desc, id desc limit 200");
    return r.rows.map(map);
  }
  const db = localDb();
  db.exec(TICKETS_SQLITE);
  return (db.prepare("select * from support_tickets order by (status = 'open') desc, id desc limit 200").all() as Record<string, unknown>[]).map(map);
}

export async function setTicketStatus(id: number, status: "open" | "closed") {
  if (pg) await pg.query("update support_tickets set status = $1 where id = $2", [status, id]);
  else localDb().prepare("update support_tickets set status = ? where id = ?").run(status, id);
}

/*
 * Ограничение частоты запросов для своих API (запись в лист ожидания, пробуждение движка).
 * Счётчик в базе, а не в памяти: на Vercel у каждого экземпляра функции своя память.
 * Окно фиксированное: в пределах окна считаем запросы, в новом — начинаем с единицы.
 */
const HITS_PG = "create table if not exists rate_hits (key text primary key, win bigint not null, n integer not null)";
const HITS_SQLITE = "create table if not exists rate_hits (key text primary key, win integer not null, n integer not null)";
const UPSERT_HIT = `insert into rate_hits (key, win, n) values (%1, %2, 1)
  on conflict (key) do update set n = case when rate_hits.win = excluded.win then rate_hits.n + 1 else 1 end, win = excluded.win
  returning n`;

/** true — можно; false — лимит на это окно исчерпан. При сбое базы пропускаем: лимит не должен ронять сайт. */
export async function hit(key: string, max: number, windowSec: number): Promise<boolean> {
  const win = Math.floor(Date.now() / 1000 / windowSec);
  try {
    if (pg) {
      await pg.query(HITS_PG);
      const r = await pg.query(UPSERT_HIT.replace("%1", "$1").replace("%2", "$2"), [key, win]);
      return Number(r.rows[0].n) <= max;
    }
    const db = localDb();
    db.exec(HITS_SQLITE);
    const r = db.prepare(UPSERT_HIT.replace("%1", "?").replace("%2", "?")).get(key, win) as { n: number };
    return r.n <= max;
  } catch (e) {
    console.error("[rate] счётчик недоступен:", e instanceof Error ? e.message : e);
    return true;
  }
}

/** IP посетителя. На Vercel x-forwarded-for перезаписывается платформой и содержит один настоящий адрес. */
export function clientIp(h: Headers) {
  return (h.get("x-forwarded-for") ?? "").split(",")[0].trim() || h.get("x-real-ip") || "local";
}

/*
 * Таблицы для рекламы и промокодов создаём один раз на процесс, а не перед каждым запросом:
 * события пишутся на каждую загрузку и экспорт.
 */
const created = new Set<string>();
export async function ensureTables(key: string, ddl: { pg: string[]; sqlite: string[] }) {
  if (created.has(key)) return;
  if (pg) for (const q of ddl.pg) await pg.query(q);
  else for (const q of ddl.sqlite) localDb().exec(q);
  created.add(key);
}

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v == null ? null : String(v));

/* ——— События воронки: регистрация, загрузка, экспорт… (сводка — на /admin) ——— */
const EVENTS = {
  pg: [
    `create table if not exists events (id bigserial primary key, name text not null, user_id text, source text,
      created_at timestamptz not null default now())`,
    "create index if not exists events_created_at on events (created_at)",
  ],
  sqlite: [
    `create table if not exists events (id integer primary key autoincrement, name text not null, user_id text, source text,
      created_at text not null)`,
    "create index if not exists events_created_at on events (created_at)",
  ],
};

export async function recordEvent(name: string, userId: string | null, source: string | null) {
  await ensureTables("events", EVENTS);
  if (pg) {
    await pg.query("insert into events (name, user_id, source) values ($1, $2, $3)", [name, userId, source]);
    return;
  }
  localDb()
    .prepare("insert into events (name, user_id, source, created_at) values (?, ?, ?, ?)")
    .run(name, userId, source, new Date().toISOString());
}

export type FunnelRow = { source: string | null; name: string; n: number };

/** Сколько каких событий было с момента since — по источникам. */
export async function funnel(since: Date): Promise<FunnelRow[]> {
  await ensureTables("events", EVENTS);
  // Считаем людей, а не нажатия: один человек с десятью экспортами — это один экспорт в воронке
  const q =
    "select source, name, count(distinct coalesce(user_id, 'e' || id)) as n from events where created_at > %1 group by source, name";
  const map = (x: Record<string, unknown>): FunnelRow => ({
    source: (x.source as string | null) ?? null,
    name: String(x.name),
    n: Number(x.n),
  });
  if (pg) return (await pg.query(q.replace("%1", "$1"), [since])).rows.map(map);
  return (localDb().prepare(q.replace("%1", "?")).all(since.toISOString()) as Record<string, unknown>[]).map(map);
}

/* ——— Промокоды: пробный Pro на N дней, одна активация на аккаунт ——— */
export type PromoCode = {
  code: string;
  plan: string;
  days: number;
  maxUses: number | null;
  used: number;
  label: string | null;
  createdAt: string;
  expiresAt: string | null;
};

const PROMO = {
  pg: [
    `create table if not exists promo_codes (code text primary key, plan text not null default 'pro', days integer not null default 7,
      max_uses integer, used integer not null default 0, label text, created_at timestamptz not null default now(), expires_at timestamptz)`,
    `create table if not exists promo_redemptions (code text not null, user_id text not null unique,
      created_at timestamptz not null default now())`,
  ],
  sqlite: [
    `create table if not exists promo_codes (code text primary key, plan text not null default 'pro', days integer not null default 7,
      max_uses integer, used integer not null default 0, label text, created_at text not null, expires_at text)`,
    `create table if not exists promo_redemptions (code text not null, user_id text not null unique, created_at text not null)`,
  ],
};

const mapPromo = (x: Record<string, unknown>): PromoCode => ({
  code: String(x.code),
  plan: String(x.plan),
  days: Number(x.days),
  maxUses: x.max_uses == null ? null : Number(x.max_uses),
  used: Number(x.used),
  label: (x.label as string | null) ?? null,
  createdAt: iso(x.created_at) ?? "",
  expiresAt: iso(x.expires_at),
});

/** Новый промокод. false — такой код уже есть. */
export async function createPromoCode(p: {
  code: string;
  plan: string;
  days: number;
  maxUses: number | null;
  label: string | null;
  expiresAt: Date | null;
}): Promise<boolean> {
  await ensureTables("promo", PROMO);
  if (pg) {
    const r = await pg.query(
      "insert into promo_codes (code, plan, days, max_uses, label, expires_at) values ($1, $2, $3, $4, $5, $6) on conflict do nothing",
      [p.code, p.plan, p.days, p.maxUses, p.label, p.expiresAt],
    );
    return (r.rowCount ?? 0) > 0;
  }
  const r = localDb()
    .prepare("insert or ignore into promo_codes (code, plan, days, max_uses, label, created_at, expires_at) values (?, ?, ?, ?, ?, ?, ?)")
    .run(p.code, p.plan, p.days, p.maxUses, p.label, new Date().toISOString(), p.expiresAt?.toISOString() ?? null);
  return Number(r.changes) > 0;
}

export async function listPromoCodes(): Promise<PromoCode[]> {
  await ensureTables("promo", PROMO);
  const q = "select * from promo_codes order by created_at desc limit 200";
  if (pg) return (await pg.query(q)).rows.map(mapPromo);
  return (localDb().prepare(q).all() as Record<string, unknown>[]).map(mapPromo);
}

export async function getPromoCode(code: string): Promise<PromoCode | null> {
  await ensureTables("promo", PROMO);
  if (pg) {
    const r = await pg.query("select * from promo_codes where code = $1", [code]);
    return r.rows[0] ? mapPromo(r.rows[0]) : null;
  }
  const row = localDb().prepare("select * from promo_codes where code = ?").get(code) as Record<string, unknown> | undefined;
  return row ? mapPromo(row) : null;
}

/** Выключить промокод: срок действия — «уже закончился». */
export async function endPromoCode(code: string) {
  await ensureTables("promo", PROMO);
  if (pg) {
    await pg.query("update promo_codes set expires_at = now() where code = $1 and (expires_at is null or expires_at > now())", [code]);
    return;
  }
  const now = new Date().toISOString();
  localDb()
    .prepare("update promo_codes set expires_at = ? where code = ? and (expires_at is null or expires_at > ?)")
    .run(now, code, now);
}

/**
 * Забрать одну активацию промокода для аккаунта. "already" — аккаунт уже активировал какой-то промокод,
 * "gone" — код закончился или истёк (проверка и списание — одним запросом, без гонок).
 */
export async function claimPromoCode(code: string, userId: string): Promise<{ plan: string; days: number } | "already" | "gone"> {
  await ensureTables("promo", PROMO);
  if (pg) {
    const ins = await pg.query("insert into promo_redemptions (code, user_id) values ($1, $2) on conflict (user_id) do nothing", [code, userId]);
    if (!ins.rowCount) return "already";
    const r = await pg.query(
      `update promo_codes set used = used + 1
        where code = $1 and (max_uses is null or used < max_uses) and (expires_at is null or expires_at > now())
        returning plan, days`,
      [code],
    );
    if (!r.rows[0]) {
      await pg.query("delete from promo_redemptions where code = $1 and user_id = $2", [code, userId]);
      return "gone";
    }
    return { plan: String(r.rows[0].plan), days: Number(r.rows[0].days) };
  }
  const db = localDb();
  const now = new Date().toISOString();
  const ins = db.prepare("insert or ignore into promo_redemptions (code, user_id, created_at) values (?, ?, ?)").run(code, userId, now);
  if (!Number(ins.changes)) return "already";
  const row = db
    .prepare(
      `update promo_codes set used = used + 1
        where code = ? and (max_uses is null or used < max_uses) and (expires_at is null or expires_at > ?)
        returning plan, days`,
    )
    .get(code, now) as { plan: string; days: number } | undefined;
  if (!row) {
    db.prepare("delete from promo_redemptions where code = ? and user_id = ?").run(code, userId);
    return "gone";
  }
  return { plan: String(row.plan), days: Number(row.days) };
}

/** Вернуть активацию, если план включить не удалось. */
export async function releasePromoCode(code: string, userId: string) {
  if (pg) {
    const r = await pg.query("delete from promo_redemptions where code = $1 and user_id = $2", [code, userId]);
    if (r.rowCount) await pg.query("update promo_codes set used = greatest(used - 1, 0) where code = $1", [code]);
    return;
  }
  const db = localDb();
  const r = db.prepare("delete from promo_redemptions where code = ? and user_id = ?").run(code, userId);
  if (Number(r.changes)) db.prepare("update promo_codes set used = max(used - 1, 0) where code = ?").run(code);
}

/*
 * План пользователя пишем прямо в таблицу Better Auth ("user": plan и "planUntil" — дополнительные поля из auth.ts).
 * Даты — как их хранит Better Auth: timestamptz в Postgres, ISO-строка в SQLite.
 */

/** Пробный план до until — только тому, у кого сейчас free или истёк срок. false — план уже другой. */
export async function setTrialPlan(userId: string, plan: string, until: Date): Promise<boolean> {
  if (pg) {
    const r = await pg.query(
      `update "user" set plan = $1, "planUntil" = $2, "updatedAt" = now()
        where id = $3 and (plan = 'free' or ("planUntil" is not null and "planUntil" <= now()))`,
      [plan, until, userId],
    );
    return (r.rowCount ?? 0) > 0;
  }
  const now = new Date().toISOString();
  const r = localDb()
    .prepare(
      `update "user" set plan = ?, "planUntil" = ?, "updatedAt" = ?
        where id = ? and (plan = 'free' or ("planUntil" is not null and "planUntil" <= ?))`,
    )
    .run(plan, until.toISOString(), now, userId, now);
  return Number(r.changes) > 0;
}

/** Срок плана вышел — возвращаем free (если за это время план не продлили). creator не трогаем никогда. */
export async function expireTrial(userId: string) {
  if (pg) {
    await pg.query(
      `update "user" set plan = 'free', "planUntil" = null, "updatedAt" = now()
        where id = $1 and plan <> 'creator' and "planUntil" is not null and "planUntil" <= now()`,
      [userId],
    );
    return;
  }
  const now = new Date().toISOString();
  localDb()
    .prepare(
      `update "user" set plan = 'free', "planUntil" = null, "updatedAt" = ?
        where id = ? and plan <> 'creator' and "planUntil" is not null and "planUntil" <= ?`,
    )
    .run(now, userId, now);
}

/* ——— Оплата (Platega): платёж создаём до перехода на оплату, тариф включаем по подтверждённому callback ——— */
const PAYMENTS = {
  pg: [
    `create table if not exists payments (id text primary key, user_id text not null, plan text not null, days int not null,
      amount int not null, status text not null default 'pending', tx_id text, created_at timestamptz not null default now(),
      paid_at timestamptz)`,
    "create index if not exists payments_created_at on payments (created_at)",
  ],
  sqlite: [
    `create table if not exists payments (id text primary key, user_id text not null, plan text not null, days integer not null,
      amount integer not null, status text not null default 'pending', tx_id text, created_at text not null, paid_at text)`,
    "create index if not exists payments_created_at on payments (created_at)",
  ],
};

export type Payment = {
  id: string;
  user_id: string;
  plan: string;
  days: number;
  amount: number;
  status: "pending" | "paid" | "canceled" | "chargeback";
  tx_id: string | null;
  created_at: string | null;
  paid_at: string | null;
};

const asPayment = (x: Record<string, unknown>): Payment => ({
  id: String(x.id),
  user_id: String(x.user_id),
  plan: String(x.plan),
  days: Number(x.days),
  amount: Number(x.amount),
  status: String(x.status) as Payment["status"],
  tx_id: (x.tx_id as string | null) ?? null,
  created_at: iso(x.created_at),
  paid_at: iso(x.paid_at),
});

export async function createPayment(p: { id: string; userId: string; plan: string; days: number; amount: number }) {
  await ensureTables("payments", PAYMENTS);
  if (pg) {
    await pg.query("insert into payments (id, user_id, plan, days, amount) values ($1, $2, $3, $4, $5)", [
      p.id, p.userId, p.plan, p.days, p.amount,
    ]);
    return;
  }
  localDb()
    .prepare("insert into payments (id, user_id, plan, days, amount, created_at) values (?, ?, ?, ?, ?, ?)")
    .run(p.id, p.userId, p.plan, p.days, p.amount, new Date().toISOString());
}

export async function setPaymentTx(id: string, txId: string) {
  await ensureTables("payments", PAYMENTS);
  if (pg) await pg.query("update payments set tx_id = $1 where id = $2", [txId, id]);
  else localDb().prepare("update payments set tx_id = ? where id = ?").run(txId, id);
}

export async function getPayment(id: string): Promise<Payment | null> {
  await ensureTables("payments", PAYMENTS);
  const row = pg
    ? (await pg.query("select * from payments where id = $1", [id])).rows[0]
    : localDb().prepare("select * from payments where id = ?").get(id);
  return row ? asPayment(row as Record<string, unknown>) : null;
}

/** Последний платёж человека — для /pay/success, когда в адресе нет id платежа. */
export async function lastPayment(userId: string): Promise<Payment | null> {
  await ensureTables("payments", PAYMENTS);
  const q = "select * from payments where user_id = %1 order by created_at desc limit 1";
  const row = pg ? (await pg.query(q.replace("%1", "$1"), [userId])).rows[0] : localDb().prepare(q.replace("%1", "?")).get(userId);
  return row ? asPayment(row as Record<string, unknown>) : null;
}

/**
 * Ждущий платёж → оплачен. Одним UPDATE: повторный callback не продлит тариф второй раз.
 * Отменённый тоже: банк бывает подтверждает СБП позже, чем Platega закрыла платёж, — деньги пришли, тариф выдаём.
 */
export async function markPaymentPaid(id: string): Promise<boolean> {
  await ensureTables("payments", PAYMENTS);
  if (pg) {
    const r = await pg.query(
      "update payments set status = 'paid', paid_at = now() where id = $1 and status in ('pending', 'canceled')",
      [id],
    );
    return (r.rowCount ?? 0) > 0;
  }
  const r = localDb()
    .prepare("update payments set status = 'paid', paid_at = ? where id = ? and status in ('pending', 'canceled')")
    .run(new Date().toISOString(), id);
  return Number(r.changes) > 0;
}

/** Оплата отмечена, а тариф выдать не удалось — платёж снова ждёт, чтобы callback или сверка выдали его заново. */
export async function reopenPayment(id: string): Promise<void> {
  await ensureTables("payments", PAYMENTS);
  if (pg) await pg.query("update payments set status = 'pending', paid_at = null where id = $1 and status = 'paid'", [id]);
  else localDb().prepare("update payments set status = 'pending', paid_at = null where id = ? and status = 'paid'").run(id);
}

/** canceled — только для ждущего; chargeback — для оплаченного (банк вернул деньги). */
export async function setPaymentStatus(id: string, status: "canceled" | "chargeback"): Promise<boolean> {
  await ensureTables("payments", PAYMENTS);
  const from = status === "canceled" ? "pending" : "paid";
  if (pg) {
    const r = await pg.query("update payments set status = $1 where id = $2 and status = $3", [status, id, from]);
    return (r.rowCount ?? 0) > 0;
  }
  const r = localDb().prepare("update payments set status = ? where id = ? and status = ?").run(status, id, from);
  return Number(r.changes) > 0;
}

export async function listPayments(limit = 30): Promise<(Payment & { email: string | null })[]> {
  await ensureTables("payments", PAYMENTS);
  const q = `select p.*, u.email from payments p left join "user" u on u.id = p.user_id order by p.created_at desc limit ${Number(limit)}`;
  const rows = pg ? (await pg.query(q)).rows : localDb().prepare(q).all();
  return (rows as Record<string, unknown>[]).map((x) => ({ ...asPayment(x), email: (x.email as string | null) ?? null }));
}

export type PlanTerm = { plan: string; until: Date | null };

/**
 * Поменять план по текущему: change получает план и срок и возвращает новые (null — не трогать).
 * В Postgres — в транзакции с блокировкой строки: два платежа одного человека не затрут друг друга.
 * Правила (продление, смена тарифа, возврат денег) — в payments.ts.
 */
export async function changePlan(userId: string, change: (cur: PlanTerm) => PlanTerm | null): Promise<PlanTerm | null> {
  const term = (x: Record<string, unknown>): PlanTerm => ({
    plan: String(x.plan ?? "free"),
    until: x.planUntil ? new Date(x.planUntil as string | Date) : null,
  });
  if (pg) {
    const c = await pg.connect();
    try {
      await c.query("begin");
      const row = (await c.query(`select plan, "planUntil" from "user" where id = $1 for update`, [userId])).rows[0];
      const next = row ? change(term(row)) : null;
      if (next) {
        await c.query(`update "user" set plan = $1, "planUntil" = $2, "updatedAt" = now() where id = $3`, [next.plan, next.until, userId]);
      }
      await c.query("commit");
      return next;
    } catch (e) {
      await c.query("rollback").catch(() => {});
      throw e;
    } finally {
      c.release();
    }
  }
  // SQLite синхронный: между чтением и записью никто не вклинится
  const db = localDb();
  const row = db.prepare(`select plan, "planUntil" from "user" where id = ?`).get(userId) as Record<string, unknown> | undefined;
  const next = row ? change(term(row)) : null;
  if (next) {
    db.prepare(`update "user" set plan = ?, "planUntil" = ?, "updatedAt" = ? where id = ?`).run(
      next.plan, next.until?.toISOString() ?? null, new Date().toISOString(), userId,
    );
  }
  return next;
}

/* ——— «Приведи друга»: личный код приглашения и кто кого привёл ———
 * invite_codes — код каждого зарегистрированного (выдаётся при первом открытии профиля);
 * invite_rewards — один друг = одна строка (friend_id уникален): повторно за того же друга дней не будет.
 * paid — пригласившему день начислен (сверх лимита друзей в месяц друг день получает, пригласивший — нет) */
const INVITES = {
  pg: [
    `create table if not exists invite_codes (user_id text primary key, code text not null unique,
      created_at timestamptz not null default now())`,
    `create table if not exists invite_rewards (friend_id text primary key, referrer_id text not null,
      paid boolean not null default false, created_at timestamptz not null default now())`,
    "create index if not exists invite_rewards_referrer on invite_rewards (referrer_id, created_at)",
  ],
  sqlite: [
    `create table if not exists invite_codes (user_id text primary key, code text not null unique, created_at text not null)`,
    `create table if not exists invite_rewards (friend_id text primary key, referrer_id text not null,
      paid integer not null default 0, created_at text not null)`,
    "create index if not exists invite_rewards_referrer on invite_rewards (referrer_id, created_at)",
  ],
};

/** Код приглашения человека; нет — создаём (make даёт случайный, при совпадении пробуем ещё раз). */
export async function inviteCodeFor(userId: string, make: () => string): Promise<string> {
  await ensureTables("invites", INVITES);
  for (let i = 0; i < 5; i++) {
    if (pg) {
      const got = await pg.query("select code from invite_codes where user_id = $1", [userId]);
      if (got.rows[0]) return String(got.rows[0].code);
      const ins = await pg.query("insert into invite_codes (user_id, code) values ($1, $2) on conflict do nothing returning code", [userId, make()]);
      if (ins.rows[0]) return String(ins.rows[0].code);
    } else {
      const db = localDb();
      const got = db.prepare("select code from invite_codes where user_id = ?").get(userId) as { code: string } | undefined;
      if (got) return got.code;
      const ins = db
        .prepare("insert or ignore into invite_codes (user_id, code, created_at) values (?, ?, ?)")
        .run(userId, make(), new Date().toISOString());
      if (Number(ins.changes)) continue; // вставили — прочитаем на следующем круге
    }
  }
  throw new Error("invite code: не удалось выдать код");
}

/** Кто пригласил по коду: только зарегистрированный (не гость). */
export async function inviterByCode(code: string): Promise<{ id: string; name: string; plan: string } | null> {
  await ensureTables("invites", INVITES);
  const q = `select u.id, u.name, u.plan from invite_codes c join "user" u on u.id = c.user_id
    where c.code = %1 and coalesce(u."isAnonymous", %2) = %2`;
  const row = pg
    ? (await pg.query(q.replace(/%1/g, "$1").replace(/%2/g, "false"), [code])).rows[0]
    : (localDb().prepare(q.replace(/%1/g, "?").replace(/%2/g, "0")).get(code) as Record<string, unknown> | undefined);
  return row ? { id: String(row.id), name: String(row.name ?? ""), plan: String(row.plan ?? "free") } : null;
}

/** Хоть раз оплатил тариф (платёж прошёл и не возвращён) — приглашать друзей можно только таким */
export async function hasPaid(userId: string): Promise<boolean> {
  await ensureTables("payments", PAYMENTS);
  const row = pg
    ? (await pg.query("select 1 from payments where user_id = $1 and status = 'paid' limit 1", [userId])).rows[0]
    : localDb().prepare("select 1 from payments where user_id = ? and status = 'paid' limit 1").get(userId);
  return Boolean(row);
}

/** Записать друга. false — за этого друга уже записано (повторно не награждаем). */
export async function addInviteReward(friendId: string, referrerId: string): Promise<boolean> {
  await ensureTables("invites", INVITES);
  if (pg) {
    const r = await pg.query("insert into invite_rewards (friend_id, referrer_id) values ($1, $2) on conflict do nothing", [friendId, referrerId]);
    return (r.rowCount ?? 0) > 0;
  }
  const r = localDb()
    .prepare("insert or ignore into invite_rewards (friend_id, referrer_id, created_at) values (?, ?, ?)")
    .run(friendId, referrerId, new Date().toISOString());
  return Number(r.changes) > 0;
}

/** Пригласившему начислен день за этого друга. */
export async function markInvitePaid(friendId: string) {
  if (pg) await pg.query("update invite_rewards set paid = true where friend_id = $1", [friendId]);
  else localDb().prepare("update invite_rewards set paid = 1 where friend_id = ?").run(friendId);
}

/** Сколько дней пригласивший получил с момента since (для лимита в месяц). */
export async function paidInvitesSince(referrerId: string, since: Date): Promise<number> {
  await ensureTables("invites", INVITES);
  if (pg) {
    const r = await pg.query("select count(*) as n from invite_rewards where referrer_id = $1 and paid and created_at > $2", [referrerId, since]);
    return Number(r.rows[0].n);
  }
  const r = localDb()
    .prepare("select count(*) as n from invite_rewards where referrer_id = ? and paid = 1 and created_at > ?")
    .get(referrerId, since.toISOString()) as { n: number };
  return Number(r.n);
}

/** Для профиля: сколько друзей пришло и сколько дней за них начислено. */
export async function inviteStats(referrerId: string): Promise<{ friends: number; days: number }> {
  await ensureTables("invites", INVITES);
  const q = "select count(*) as friends, sum(case when paid then 1 else 0 end) as days from invite_rewards where referrer_id = %1";
  const row = pg
    ? (await pg.query(q.replace("%1", "$1"), [referrerId])).rows[0]
    : (localDb().prepare(q.replace("%1", "?").replace("when paid then", "when paid = 1 then")).get(referrerId) as Record<string, unknown>);
  return { friends: Number(row?.friends ?? 0), days: Number(row?.days ?? 0) };
}

/* ——— Письма-напоминания: что кому уже отправили и кто отписался ———
 * mail_log — одна строка на письмо (кто, какое, к чему: срок плана, день готовых клипов); вставка «занимает»
 * письмо до отправки, поэтому два запуска рассылки одно и то же не пришлют. mail_optout — отписавшиеся */
const MAILS = {
  pg: [
    `create table if not exists mail_log (user_id text not null, kind text not null, ref text not null default '',
      sent_at timestamptz not null default now(), primary key (user_id, kind, ref))`,
    "create table if not exists mail_optout (user_id text primary key, created_at timestamptz not null default now())",
  ],
  sqlite: [
    `create table if not exists mail_log (user_id text not null, kind text not null, ref text not null default '',
      sent_at text not null, primary key (user_id, kind, ref))`,
    "create table if not exists mail_optout (user_id text primary key, created_at text not null)",
  ],
};

/** Занять письмо: false — такое уже отправлено (или отправляется). */
export async function claimMail(userId: string, kind: string, ref = ""): Promise<boolean> {
  await ensureTables("mails", MAILS);
  if (pg) {
    const r = await pg.query("insert into mail_log (user_id, kind, ref) values ($1, $2, $3) on conflict do nothing", [userId, kind, ref]);
    return (r.rowCount ?? 0) > 0;
  }
  const r = localDb()
    .prepare("insert or ignore into mail_log (user_id, kind, ref, sent_at) values (?, ?, ?, ?)")
    .run(userId, kind, ref, new Date().toISOString());
  return Number(r.changes) > 0;
}

/** Письмо не ушло — освобождаем, следующая рассылка попробует снова. */
export async function releaseMail(userId: string, kind: string, ref = "") {
  if (pg) await pg.query("delete from mail_log where user_id = $1 and kind = $2 and ref = $3", [userId, kind, ref]);
  else localDb().prepare("delete from mail_log where user_id = ? and kind = ? and ref = ?").run(userId, kind, ref);
}

export async function setMailOptOut(userId: string, out: boolean) {
  await ensureTables("mails", MAILS);
  if (pg) {
    if (out) await pg.query("insert into mail_optout (user_id) values ($1) on conflict do nothing", [userId]);
    else await pg.query("delete from mail_optout where user_id = $1", [userId]);
    return;
  }
  const db = localDb();
  if (out) db.prepare("insert or ignore into mail_optout (user_id, created_at) values (?, ?)").run(userId, new Date().toISOString());
  else db.prepare("delete from mail_optout where user_id = ?").run(userId);
}

export async function mailOptedOut(userId: string): Promise<boolean> {
  await ensureTables("mails", MAILS);
  const row = pg
    ? (await pg.query("select 1 from mail_optout where user_id = $1", [userId])).rows[0]
    : localDb().prepare("select 1 from mail_optout where user_id = ?").get(userId);
  return Boolean(row);
}

export type MailTarget = { id: string; email: string; name: string; plan: string; until: Date | null; at: Date | null };

// Кому вообще можно писать: зарегистрированный, почта подтверждена и настоящая (у Telegram — заглушка .invalid),
// не отписался. В SQLite флаги — 0/1, в Postgres — boolean
const REACHABLE = `coalesce(u."isAnonymous", %F) = %F and u."emailVerified" = %T and u.email not like '%.invalid'
  and not exists (select 1 from mail_optout o where o.user_id = u.id)`;
const sqlFor = (q: string) =>
  pg ? q.replace(/%F/g, "false").replace(/%T/g, "true") : q.replace(/%F/g, "0").replace(/%T/g, "1");

const asTarget = (x: Record<string, unknown>): MailTarget => ({
  id: String(x.id),
  email: String(x.email),
  name: String(x.name ?? ""),
  plan: String(x.plan ?? "free"),
  until: x.planUntil ? new Date(x.planUntil as string | Date) : null,
  at: x.at ? new Date(x.at as string | Date) : null,
});

/** Платный план со сроком, который кончается между from и to (и письма про этот срок ещё не было). */
export async function plansEndingBetween(from: Date, to: Date, limit: number): Promise<MailTarget[]> {
  await ensureTables("mails", MAILS);
  const q = sqlFor(`select u.id, u.email, u.name, u.plan, u."planUntil" from "user" u
    where u.plan in ('pro', 'studio') and u."planUntil" > %1 and u."planUntil" <= %2 and ${REACHABLE}
    order by u."planUntil" limit ${Math.floor(limit)}`);
  if (pg) return (await pg.query(q.replace("%1", "$1").replace("%2", "$2"), [from, to])).rows.map(asTarget);
  return (localDb().prepare(q.replace("%1", "?").replace("%2", "?")).all(from.toISOString(), to.toISOString()) as Record<string, unknown>[]).map(
    asTarget,
  );
}

/**
 * Видео обработано между from и to, а после этого человек ничего не скачал и не экспортировал;
 * письма «клипы ждут» за последние 7 дней не было. at — когда видео обработано (последнее такое)
 */
export async function clipsWaiting(from: Date, to: Date, limit: number): Promise<MailTarget[]> {
  await ensureTables("events", EVENTS);
  await ensureTables("mails", MAILS);
  const q = sqlFor(`select u.id, u.email, u.name, u.plan, u."planUntil", max(e.created_at) as at
    from events e join "user" u on u.id = e.user_id
    where e.name = 'processed' and e.created_at > %1 and e.created_at <= %2 and ${REACHABLE}
      and not exists (select 1 from events d where d.user_id = e.user_id and d.name in ('download', 'export') and d.created_at > e.created_at)
      and not exists (select 1 from mail_log m where m.user_id = u.id and m.kind = 'clips' and m.sent_at > %3)
    group by u.id, u.email, u.name, u.plan, u."planUntil" limit ${Math.floor(limit)}`);
  const week = new Date(Date.now() - 7 * 86400_000);
  if (pg) return (await pg.query(q.replace("%1", "$1").replace("%2", "$2").replace("%3", "$3"), [from, to, week])).rows.map(asTarget);
  return (
    localDb()
      .prepare(q.replace("%1", "?").replace("%2", "?").replace("%3", "?"))
      .all(from.toISOString(), to.toISOString(), week.toISOString()) as Record<string, unknown>[]
  ).map(asTarget);
}

/** Для /admin: сколько каких писем ушло с момента since. */
export async function mailCounts(since: Date): Promise<Record<string, number>> {
  await ensureTables("mails", MAILS);
  const q = "select kind, count(*) as n from mail_log where sent_at > %1 group by kind";
  const rows = pg
    ? (await pg.query(q.replace("%1", "$1"), [since])).rows
    : (localDb().prepare(q.replace("%1", "?")).all(since.toISOString()) as Record<string, unknown>[]);
  return Object.fromEntries(rows.map((r: Record<string, unknown>) => [String(r.kind), Number(r.n)]));
}

/** Сколько событий каждого вида у человека (для наклеек за достижения; since — с этого момента, для итогов месяца). */
export async function eventCounts(userId: string, names: readonly string[], since?: Date): Promise<Record<string, number>> {
  await ensureTables("events", EVENTS);
  if (!names.length) return {};
  const marks = names.map((_, i) => (pg ? `$${i + 2}` : "?")).join(", ");
  const after = since ? ` and created_at > ${pg ? `$${names.length + 2}` : "?"}` : "";
  const q = `select name, count(*) as n from events where user_id = ${pg ? "$1" : "?"} and name in (${marks})${after} group by name`;
  const args = since ? [userId, ...names, pg ? since : since.toISOString()] : [userId, ...names];
  const rows = pg ? (await pg.query(q, args)).rows : (localDb().prepare(q).all(...(args as string[])) as Record<string, unknown>[]);
  return Object.fromEntries(rows.map((r: Record<string, unknown>) => [String(r.name), Number(r.n)]));
}

/* ——— Ссылки на клипы (/c/<id>): ролик и обложка лежат в Vercel Blob, здесь — кто, что и до какого числа ———
 * status: pending — место под ссылку занято, файлы ещё грузятся; ready — страница открывается */
const SHARES = {
  pg: [
    `create table if not exists share_links (id text primary key, user_id text not null, title text not null default '',
      video_url text, poster_url text, width integer, height integer, status text not null default 'pending',
      views integer not null default 0, created_at timestamptz not null default now(), expires_at timestamptz)`,
    "create index if not exists share_links_user on share_links (user_id, created_at)",
  ],
  sqlite: [
    `create table if not exists share_links (id text primary key, user_id text not null, title text not null default '',
      video_url text, poster_url text, width integer, height integer, status text not null default 'pending',
      views integer not null default 0, created_at text not null, expires_at text)`,
    "create index if not exists share_links_user on share_links (user_id, created_at)",
  ],
};

export type ShareLink = {
  id: string;
  userId: string;
  title: string;
  videoUrl: string | null;
  posterUrl: string | null;
  width: number | null;
  height: number | null;
  status: "pending" | "ready";
  views: number;
  createdAt: Date;
  expiresAt: Date | null;
};

const asShare = (x: Record<string, unknown>): ShareLink => ({
  id: String(x.id),
  userId: String(x.user_id),
  title: String(x.title ?? ""),
  videoUrl: (x.video_url as string | null) ?? null,
  posterUrl: (x.poster_url as string | null) ?? null,
  width: x.width == null ? null : Number(x.width),
  height: x.height == null ? null : Number(x.height),
  status: x.status === "ready" ? "ready" : "pending",
  views: Number(x.views ?? 0),
  createdAt: new Date(x.created_at as string | Date),
  expiresAt: x.expires_at ? new Date(x.expires_at as string | Date) : null,
});

export async function createShare(id: string, userId: string, title: string) {
  await ensureTables("shares", SHARES);
  if (pg) await pg.query("insert into share_links (id, user_id, title) values ($1, $2, $3)", [id, userId, title]);
  else localDb().prepare("insert into share_links (id, user_id, title, created_at) values (?, ?, ?, ?)").run(id, userId, title, new Date().toISOString());
}

export async function getShare(id: string): Promise<ShareLink | null> {
  await ensureTables("shares", SHARES);
  const row = pg
    ? (await pg.query("select * from share_links where id = $1", [id])).rows[0]
    : (localDb().prepare("select * from share_links where id = ?").get(id) as Record<string, unknown> | undefined);
  return row ? asShare(row) : null;
}

/** Файлы загружены — ссылка готова и живёт до expiresAt. */
export async function readyShare(id: string, s: { videoUrl: string; posterUrl: string | null; width: number; height: number; expiresAt: Date }) {
  if (pg) {
    await pg.query(
      `update share_links set video_url = $2, poster_url = $3, width = $4, height = $5, status = 'ready', expires_at = $6 where id = $1`,
      [id, s.videoUrl, s.posterUrl, s.width, s.height, s.expiresAt],
    );
    return;
  }
  localDb()
    .prepare(`update share_links set video_url = ?, poster_url = ?, width = ?, height = ?, status = 'ready', expires_at = ? where id = ?`)
    .run(s.videoUrl, s.posterUrl, s.width, s.height, s.expiresAt.toISOString(), id);
}

export async function countShareView(id: string) {
  if (pg) await pg.query("update share_links set views = views + 1 where id = $1", [id]);
  else localDb().prepare("update share_links set views = views + 1 where id = ?").run(id);
}

/** Просроченные ссылки и брошенные (файлы так и не догрузили за сутки) — на удаление. */
export async function staleShares(now = new Date()): Promise<ShareLink[]> {
  await ensureTables("shares", SHARES);
  const day = new Date(now.getTime() - 86400_000);
  const q = "select * from share_links where (status = 'ready' and expires_at < %1) or (status = 'pending' and created_at < %2) limit 200";
  const rows = pg
    ? (await pg.query(q.replace("%1", "$1").replace("%2", "$2"), [now, day])).rows
    : (localDb().prepare(q.replace("%1", "?").replace("%2", "?")).all(now.toISOString(), day.toISOString()) as Record<string, unknown>[]);
  return rows.map(asShare);
}

export async function deleteShare(id: string) {
  if (pg) await pg.query("delete from share_links where id = $1", [id]);
  else localDb().prepare("delete from share_links where id = ?").run(id);
}
