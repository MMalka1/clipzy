import "server-only";
import { randomInt } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint, getSessionFromCtx } from "better-auth/api";
import { Pool } from "pg";
import { clientIp, hit, localDb, pg } from "./db";

/*
 * Имена пользователей уникальны среди зарегистрированных: «123» уже есть — второй «123» поставить нельзя.
 * Гости (анонимные аккаунты Better Auth, все — «Гость») не в счёт ни с одной стороны.
 *
 * Сравниваем по ключу: без лишних и «невидимых» символов, без разницы в регистре, «ё» = «е»
 * («Тёма», « тема », «ТЕМА» — одно имя). Хранится имя как ввели: только обрезаны и схлопнуты пробелы.
 * Похожие буквы разных алфавитов (кириллическая «а» и латинская «a») — разные: имя видят только сам человек
 * и админка, выдать себя за другого негде, а склейка алфавитов путала бы ключ без пользы.
 *
 * Проверка — в хуках Better Auth (auth.ts), то есть на любом пути, а не только в форме.
 * Уникального индекса в базе нет намеренно:
 *  - в рабочей базе уже могут быть одинаковые имена (до этой проверки) — CREATE UNIQUE INDEX на них упадёт,
 *    а индекс «только для новых строк» не сравнит новое имя со старыми;
 *  - индекс по ключу в SQL расходился бы с nameKey в редких символах и ронял бы вход через Google/Telegram,
 *    который блокировать нельзя.
 * Остаётся гонка: двое в одну и ту же долю секунды берут одно свободное имя — получат оба. Это редко и безвредно.
 */

export const NAME_MAX = 60;
/** Код ошибки для клиента (authErrorText и формы показывают понятный текст). */
export const NAME_TAKEN = "NAME_TAKEN";

/** Имя как его храним: без пробелов по краям, внутри — по одному, не длиннее NAME_MAX символов. */
export function cleanName(raw: unknown): string {
  const s = String(raw ?? "").trim().replace(/\s+/g, " ");
  const chars = Array.from(s); // по символам, а не по половинкам эмодзи
  return chars.length > NAME_MAX ? chars.slice(0, NAME_MAX).join("").trimEnd() : s;
}

/** Символы и диапазоны [от, до] — строкой для класса регулярки: «от-до» работает и в JS (флаг u), и в Postgres. */
const chars = (list: (number | [number, number])[]) =>
  list
    .map((c) => (typeof c === "number" ? String.fromCodePoint(c) : `${String.fromCodePoint(c[0])}-${String.fromCodePoint(c[1])}`))
    .join("");
// Невидимые: все «игнорируемые по умолчанию» символы Юникода (Default_Ignorable_Code_Point: мягкий перенос,
// нулевая ширина, управление направлением письма, селекторы вариантов, теги, буквы-«пустышки»), якоря аннотаций
// FFF9–FFFB и управляющие символы (кроме пробельных и нуля — нуль в тексте Postgres не бывает).
// В ключе их нет — «Алекс» с пробелом нулевой ширины или «123» с селектором варианта на глаз не отличить от оригинала
const INVISIBLE = chars([
  [0x01, 0x08], [0x0e, 0x1f], [0x7f, 0x9f], 0xad, 0x34f, 0x61c, [0x115f, 0x1160], [0x17b4, 0x17b5], [0x180b, 0x180f],
  [0x200b, 0x200f], [0x202a, 0x202e], [0x2060, 0x206f], 0x3164, [0xfe00, 0xfe0f], 0xfeff, 0xffa0, [0xfff0, 0xfffb],
  [0x1bca0, 0x1bca3], [0x1d173, 0x1d17a], [0xe0000, 0xe0fff],
]);
// Пробелы — те, что \s в JS (кроме FEFF — он среди невидимых), и пустой символ Брайля 2800 — выглядит как пробел.
// Списком, без \s: тот же класс уходит в регулярку Postgres, и правила должны совпасть один в один
const SPACES = chars([
  [0x09, 0x0d], 0x20, 0xa0, 0x1680, [0x2000, 0x200a], 0x2028, 0x2029, 0x202f, 0x205f, 0x2800, 0x3000,
]);
const INVISIBLE_CLASS = `[${INVISIBLE}]`;
const SPACES_CLASS = `[${SPACES}]+`;
const invisibleRe = new RegExp(INVISIBLE_CLASS, "gu");
const spacesRe = new RegExp(SPACES_CLASS, "gu");

/**
 * Ключ для сравнения имён: NFKC (полноширинные цифры, неразрывный пробел → обычные), без невидимых символов,
 * пробелы схлопнуты и обрезаны, строчные буквы, «ё» → «е», греческая конечная «ς» → «σ» (где сигма конечная,
 * JS и Postgres решают по-разному). Пустой ключ — имени по сути нет.
 */
export function nameKey(name: string): string {
  return name
    .normalize("NFKC")
    .replace(invisibleRe, "")
    .replace(spacesRe, " ")
    .replace(/^ | $/g, "")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/ς/g, "σ");
}

/*
 * Ключ в SQL — те же шаги, что в nameKey.
 * Postgres: $2 и $3 — классы INVISIBLE_CLASS и SPACES_CLASS (одни и те же строки для JS и базы).
 * lower() понимает кириллицу только при юникодной локали базы — проверяем это один раз (pgMode);
 * если нет — сравниваем имена в JS (медленнее, но верно).
 * SQLite: своя функция с nameKey из JS — встроенный lower() в SQLite знает только латиницу.
 */
const PG_KEY = (x: string) =>
  `translate(lower(btrim(regexp_replace(regexp_replace(normalize(${x}, NFKC), $2, '', 'g'), $3, ' ', 'g'), ' ')), 'ёς', 'еσ')`;
const SQLITE_KEY = "clipzy_name_key";
// Зарегистрированный, не гость (в SQLite флаг — 0/1/null, в Postgres — boolean)
const REAL = `not coalesce("isAnonymous", false)`;

/*
 * Проверяем имена через своё маленькое подключение, а не через общий pg из db.ts.
 * Регистрация по почте и вход через Google идут в транзакции Better Auth: она держит одно соединение общего
 * пула (max 5), пока хук создания пользователя ждёт проверку имени. Возьми проверка второе соединение из того же
 * пула — пять одновременных регистраций заняли бы весь пул и ждали друг друга вечно, а с ними и весь сайт
 * на этом экземпляре функции. Здесь соединение берётся только на время одного запроса и ничего больше не ждёт.
 */
const lookup = pg
  ? new Pool({ connectionString: process.env.DATABASE_URL, max: 2, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 3_000 })
  : null;
lookup?.on("error", (e) => console.error("[names] соединение для проверки имён оборвалось:", e.message));

// Проба ключа: кириллица, «ё», NFKC (полноширинная цифра), невидимые (и вне BMP — тег E0041), разные пробелы
const PROBE = "  Ёлка\u00a0ТЕСТ\u200b\ufe0f\u{e0041}  Über\u2800１ ";
let pgMode: Promise<"sql" | "scan"> | null = null;

function pgKeyMode(): Promise<"sql" | "scan"> {
  if (!lookup) return Promise.resolve("scan");
  const db = lookup;
  pgMode ??= db
    .query(`select ${PG_KEY("$1::text")} as k`, [PROBE, INVISIBLE_CLASS, SPACES_CLASS])
    .then((r) => {
      if (r.rows[0]?.k === nameKey(PROBE)) return "sql" as const;
      console.warn("[names] ключ имени в Postgres не совпал с JS (локаль базы?) — сравниваем имена в JS");
      return "scan" as const;
    })
    .catch((e) => {
      pgMode = null; // сбой связи — проверим снова при следующем запросе
      console.warn("[names] проверка ключа имени в Postgres не удалась:", e instanceof Error ? e.message : e);
      return "scan" as const;
    });
  return pgMode;
}

const withKeyFn = new WeakSet<DatabaseSync>();
function sqlite(): DatabaseSync {
  const db = localDb();
  if (!withKeyFn.has(db)) {
    db.function(SQLITE_KEY, { deterministic: true }, (v) => (typeof v === "string" ? nameKey(v) : null));
    withKeyFn.add(db);
  }
  return db;
}

/**
 * Ключи имён зарегистрированных пользователей (кроме except), равные key.
 * family — ещё и «key …» целиком: «имя 2», «имя 3», — чтобы подобрать свободный номер одним запросом.
 */
async function matchingKeys(key: string, except: string, family: boolean): Promise<string[]> {
  const limit = family ? 1000 : 1;
  if (lookup) {
    if ((await pgKeyMode()) === "sql") {
      const r = await lookup.query(
        `select k from (select ${PG_KEY("name")} as k from "user" where ${REAL} and id <> $4) t
          where k = $1${family ? " or left(k, char_length($1) + 1) = $1 || ' '" : ""} limit ${limit}`,
        [key, INVISIBLE_CLASS, SPACES_CLASS, except],
      );
      return r.rows.map((x: { k: string }) => x.k);
    }
    const r = await lookup.query(`select name from "user" where ${REAL} and id <> $1`, [except]);
    return r.rows
      .map((x: { name: string }) => nameKey(String(x.name ?? "")))
      .filter((k: string) => k === key || (family && k.startsWith(key + " ")));
  }
  const rows = sqlite()
    .prepare(
      `select k from (select ${SQLITE_KEY}(name) as k from "user" where ${REAL} and id <> ?)
        where k = ?${family ? " or substr(k, 1, length(?) + 1) = ? || ' '" : ""} limit ${limit}`,
    )
    .all(...(family ? [except, key, key, key] : [except, key])) as { k: string }[];
  return rows.map((x) => x.k);
}

/**
 * Занято ли имя другим зарегистрированным пользователем. exceptUserId — сам человек (переименование).
 * Сбой базы не должен ронять регистрацию — тогда считаем, что свободно.
 */
export async function nameTaken(name: string, exceptUserId?: string | null): Promise<boolean> {
  const key = nameKey(cleanName(name));
  if (!key) return false;
  try {
    return (await matchingKeys(key, exceptUserId ?? "", false)).length > 0;
  } catch (e) {
    console.error("[names] проверка имени не удалась — пропускаем:", e instanceof Error ? e.message : e);
    return false;
  }
}

/** «Имя» + « хвост», не длиннее NAME_MAX: длинное имя укорачиваем, хвост не трогаем. */
function withSuffix(base: string, tail: string) {
  const room = NAME_MAX - tail.length - 1;
  const head = Array.from(base);
  return `${head.length > room ? head.slice(0, room).join("").trimEnd() : base} ${tail}`;
}

const TAIL_CHARS = "abcdefghjkmnpqrstuvwxyz23456789";
const randomTail = () => Array.from({ length: 4 }, () => TAIL_CHARS[randomInt(TAIL_CHARS.length)]).join("");

/**
 * Свободный вариант имени — для входа через Google/Telegram и других автоматических аккаунтов:
 * «Имя», занято — «Имя 2», «Имя 3»…; не нашлось за несколько проверок — «Имя k7m2». Вход не блокируем никогда.
 */
export async function freeName(name: string, exceptUserId?: string | null): Promise<string> {
  const base = cleanName(name);
  const key = nameKey(base);
  if (!key) return base;
  const except = exceptUserId ?? "";
  try {
    const taken = new Set(await matchingKeys(key, except, true));
    if (!taken.has(key)) return base;
    // Среди номеров 2…taken.size+2 хотя бы один свободен. Найденный перепроверяем точным запросом:
    // список мог обрезаться лимитом, а у длинного имени с номером укорачивается начало
    let checks = 0;
    for (let n = 2; n <= taken.size + 2 && checks < 3; n++) {
      const candidate = withSuffix(base, String(n));
      if (taken.has(nameKey(candidate))) continue;
      checks++;
      if (!(await nameTaken(candidate, except))) return candidate;
    }
  } catch (e) {
    console.error("[names] подбор свободного имени не удался:", e instanceof Error ? e.message : e);
    return base;
  }
  let candidate = withSuffix(base, randomTail());
  for (let i = 0; i < 2 && (await nameTaken(candidate, except)); i++) candidate = withSuffix(base, randomTail());
  return candidate;
}

/**
 * GET /api/auth/name-available?name=… — подсказка «имя занято», пока человек печатает (регистрация, профиль).
 * Только подсказка: решает проверка при сохранении в хуках auth.ts. Лимит — наш счётчик hit() по адресу.
 */
export const nameCheck = () =>
  ({
    id: "name-check",
    endpoints: {
      nameAvailable: createAuthEndpoint("/name-available", { method: "GET" }, async (ctx) => {
        const ip = clientIp(ctx.request?.headers ?? ctx.headers ?? new Headers());
        if (!(await hit(`name-check:${ip}`, 60, 300))) throw new APIError("TOO_MANY_REQUESTS");
        ctx.setHeader("Cache-Control", "no-store");
        const name = cleanName(String(ctx.query?.name ?? "").slice(0, 400));
        if (!nameKey(name)) return ctx.json({ available: true });
        const session = await getSessionFromCtx(ctx, { disableRefresh: true }).catch(() => null);
        const me = session && !(session.user as { isAnonymous?: boolean | null }).isAnonymous ? session.user : null;
        // Своё же имя (хоть другими буквами) — для себя свободно
        if (me && nameKey(cleanName(me.name)) === nameKey(name)) return ctx.json({ available: true });
        return ctx.json({ available: !(await nameTaken(name, me?.id)) });
      }),
    },
  }) satisfies BetterAuthPlugin;
