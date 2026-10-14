import "server-only";
import { ensureTables, localDb, pg } from "@/lib/db";

/*
 * Сохранённые проекты: правки редактора (монтаж, стиль, хуки, надписи, правки субтитров) по пользователю и проекту
 * движка. Сам проект живёт на движке, а правки — здесь: база работает всегда, даже когда машина движка спит, и
 * сохранение не тратит её лимит. state — JSON строкой (что внутри, знает редактор: src/lib/project-save.ts).
 *
 * rev — номер версии, его выдаёт сервер (1, 2, 3…). Редактор присылает base — версию, с которой он работал;
 * запись проходит, только если на сервере она же. Иначе правки в другой вкладке или на другом устройстве новее —
 * отвечаем конфликтом и текущей версией, а что делать, решает человек («открыть их» или «оставить мою»).
 * Часы браузера ни при чём: устройство с убежавшими часами ничего не затрёт.
 */
const TABLE = {
  pg: [
    `create table if not exists project_state (user_id text not null, job_id text not null, state text not null,
      rev bigint not null, updated_at timestamptz not null default now(), primary key (user_id, job_id))`,
  ],
  sqlite: [
    `create table if not exists project_state (user_id text not null, job_id text not null, state text not null,
      rev integer not null, updated_at text not null, primary key (user_id, job_id))`,
  ],
};
const ready = () => ensureTables("project_state", TABLE);

// Сколько проектов с правками держим на человека: старые (давно не открывали) уступают место новым
const MAX_ROWS = 60;
const MAX_ROWS_GUEST = 15;
// Правки, которые не открывали и не меняли два месяца, убираем: проекта на движке столько уже нет
const KEEP_DAYS = 60;
let prunedAt = 0;

// Плейсхолдеры по номеру (%1…%5 в любом порядке): в Postgres — $N, в SQLite — ?N (простой ? брал бы по порядку)
const ph = (q: string) => q.replace(/%(\d)/g, pg ? "$$$1" : "?$1");
const now = () => (pg ? new Date() : new Date().toISOString());

type Row = { state: string; rev: number };
const toRow = (x: { state: unknown; rev: unknown } | undefined): Row | null =>
  x ? { state: String(x.state), rev: Number(x.rev) || 0 } : null;

async function one(q: string, args: unknown[]): Promise<Record<string, unknown> | undefined> {
  if (pg) return (await pg.query(ph(q), args)).rows[0];
  return localDb().prepare(ph(q)).get(...(args as never[])) as Record<string, unknown> | undefined;
}

async function run(q: string, args: unknown[]) {
  if (pg) await pg.query(ph(q), args);
  else localDb().prepare(ph(q)).run(...(args as never[]));
}

/** Сохранённые правки проекта или null — их нет. Открыли проект — правки считаются живыми (уборка их не тронет) */
export async function readProjectState(userId: string, jobId: string): Promise<Row | null> {
  await ready();
  const row = toRow(
    (await one("select state, rev from project_state where user_id = %1 and job_id = %2", [userId, jobId])) as
      | { state: unknown; rev: unknown }
      | undefined,
  );
  if (row) {
    const day = pg ? "now() - interval '1 day'" : `'${new Date(Date.now() - 86400_000).toISOString()}'`;
    await run(
      `update project_state set updated_at = %3 where user_id = %1 and job_id = %2 and updated_at < ${day}`,
      [userId, jobId, now()],
    ).catch(() => {});
  }
  return row;
}

/**
 * Записать правки поверх версии base (0 — правок на сервере ещё не было). ok — записали, rev — новая версия;
 * conflict — на сервере уже другая версия (current; null — её удалили), ничего не записали
 */
export async function writeProjectState(
  userId: string,
  jobId: string,
  state: string,
  base: number,
  guest: boolean,
): Promise<{ ok: true; rev: number } | { ok: false; current: Row | null }> {
  await ready();
  await prune();
  let saved: Record<string, unknown> | undefined;
  if (base === 0) {
    await keepRoom(userId, guest ? MAX_ROWS_GUEST : MAX_ROWS);
    saved = await one(
      `insert into project_state (user_id, job_id, state, rev, updated_at) values (%1, %2, %3, 1, %4)
        on conflict (user_id, job_id) do nothing returning rev`,
      [userId, jobId, state, now()],
    );
  } else {
    saved = await one(
      `update project_state set state = %3, rev = rev + 1, updated_at = %4
        where user_id = %1 and job_id = %2 and rev = %5 returning rev`,
      [userId, jobId, state, now(), base],
    );
  }
  if (saved) return { ok: true, rev: Number(saved.rev) };
  return { ok: false, current: await readProjectState(userId, jobId) };
}

/** Место под ещё один проект: у человека уже предел — убираем правки проектов, которые дольше всех не трогали */
async function keepRoom(userId: string, max: number) {
  const n = Number((await one("select count(*) as n from project_state where user_id = %1", [userId]))?.n) || 0;
  if (n < max) return;
  await run(
    `delete from project_state where user_id = %1 and job_id in
      (select job_id from project_state where user_id = %1 order by updated_at asc limit %2)`.replace(/%1/g, pg ? "$1" : "?1").replace("%2", pg ? "$2" : "?2"),
    [userId, n - max + 1],
  );
}

/** Проект удалили (или его больше нет на движке) — правки тоже */
export async function deleteProjectState(userId: string, jobId: string) {
  await ready();
  await run("delete from project_state where user_id = %1 and job_id = %2", [userId, jobId]);
}

/**
 * Гость вошёл или зарегистрировался — его проекты движок переписывает на аккаунт, правки переезжают туда же.
 * Если у аккаунта у того же проекта уже есть свои правки, остаются они; остальное от гостя удаляем
 */
export async function moveProjectStates(from: string, to: string) {
  await ready();
  const move = `update project_state set user_id = %2 where user_id = %1
    and job_id not in (select job_id from project_state where user_id = %2)`;
  if (pg) await pg.query(move.replace(/%(\d)/g, "$$$1"), [from, to]);
  else localDb().prepare(move.replace(/%1/g, "?1").replace(/%2/g, "?2")).run(from, to);
  await run("delete from project_state where user_id = %1", [from]);
}

/** Раз в час на процесс — убрать заброшенные правки (их проектов на движке давно нет) */
async function prune() {
  if (Date.now() - prunedAt < 3600_000) return;
  prunedAt = Date.now();
  try {
    if (pg) await pg.query(`delete from project_state where updated_at < now() - interval '${KEEP_DAYS} days'`);
    else
      localDb()
        .prepare("delete from project_state where updated_at < ?")
        .run(new Date(Date.now() - KEEP_DAYS * 86400_000).toISOString());
  } catch (e) {
    console.error("[project] уборка старых правок не удалась:", e instanceof Error ? e.message : e);
  }
}
