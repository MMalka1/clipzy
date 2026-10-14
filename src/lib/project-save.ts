/*
 * Проект сохраняется: всё, что человек поправил в редакторе (монтаж, стиль, хуки, надписи, правки субтитров, язык),
 * живёт на сервере (api/project/[id] → база сайта) по пользователю и проекту, плюс копия в браузере.
 * Правите — сначала в браузер (сразу, без сети), потом на сервер (с задержкой). Закрыли вкладку — дописываем
 * из pagehide.
 *
 * Версии выдаёт сервер (rev: 1, 2, 3…). Копия в браузере помнит base — версию сервера, с которой начаты правки, и
 * dirty — дошли ли они. Открыли проект: недошедшие правки поверх той же версии — досылаем; на сервере новее —
 * берём серверное. Сохранение поверх чужой версии сервер не пропускает (конфликт) — решает человек.
 */

type Range = { start: number; end: number };

/** Правки субтитров одного языка: sig — отпечаток расшифровки, к которой их делали; неизменённая фраза — её id */
export type SubsEntry = { sig: string; seq: unknown[] };

export type SavedProject = {
  v: 1;
  /** Настройки редактора (Settings): что понятно — подставим, остальное — по умолчанию */
  settings: Record<string, unknown>;
  /** Свои края клипов — по id клипа */
  trims: Record<string, Range>;
  /** Удалённые куски, разрезы и «Холодное начало» — по клипу (id или "all") */
  cuts: Record<string, Range[]>;
  splits: Record<string, number[]>;
  colds: Record<string, Range>;
  /** Хуки, которые человек вписал сам: «язык:клип» → текст */
  hooks: Record<string, string>;
  overlays: unknown[];
  lang: string;
  selected: number | "all";
  subs: Record<string, SubsEntry>;
};

const LOCAL = "clipzy:project:v2:";

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const isRange = (v: unknown): v is Range => isObj(v) && isNum(v.start) && isNum(v.end) && v.end > v.start;

/** Сохранённое могли испортить (старая версия сайта, руками) — оставляем только целое, остальное по умолчанию */
export function cleanProject(raw: unknown): SavedProject | null {
  if (!isObj(raw) || raw.v !== 1) return null;
  const map = <T>(v: unknown, ok: (x: unknown) => x is T): Record<string, T> =>
    isObj(v) ? Object.fromEntries(Object.entries(v).filter((e): e is [string, T] => ok(e[1]))) : {};
  const ranges = (x: unknown): x is Range[] => Array.isArray(x) && x.length <= 200 && x.every(isRange);
  const nums = (x: unknown): x is number[] => Array.isArray(x) && x.length <= 500 && x.every(isNum);
  const text = (x: unknown): x is string => typeof x === "string" && x.length <= 500;
  const subs = (x: unknown): x is SubsEntry => isObj(x) && typeof x.sig === "string" && Array.isArray(x.seq);
  const sel = raw.selected;
  return {
    v: 1,
    settings: isObj(raw.settings) ? raw.settings : {},
    trims: map(raw.trims, isRange),
    cuts: map(raw.cuts, ranges),
    splits: map(raw.splits, nums),
    colds: map(raw.colds, isRange),
    hooks: map(raw.hooks, text),
    overlays: Array.isArray(raw.overlays) ? raw.overlays.slice(0, 50) : [],
    lang: typeof raw.lang === "string" && /^[a-z]{2,5}$/.test(raw.lang) ? raw.lang : "orig",
    selected: sel === "all" || isNum(sel) ? sel : "all",
    subs: map(raw.subs, subs),
  };
}

/* ——— Копия в браузере ——— */

type Local = { base: number; dirty: boolean; state: unknown };

export function readLocal(id: string): Local | null {
  try {
    const raw = localStorage.getItem(LOCAL + id);
    if (!raw) return null;
    const data = JSON.parse(raw) as Partial<Local> | null;
    return data && isNum(data.base) ? { base: data.base, dirty: data.dirty === true, state: data.state } : null;
  } catch {
    return null;
  }
}

/** state — уже JSON. false — места нет или хранилище запрещено: тогда держимся за сервер */
export function writeLocal(id: string, base: number, dirty: boolean, state: string): boolean {
  const raw = `{"base":${base},"dirty":${dirty},"state":${state}}`;
  try {
    localStorage.setItem(LOCAL + id, raw);
    return true;
  } catch {
    // Нет места — убираем половину копий других проектов (сначала уже дошедшие до сервера) и пробуем ещё раз
    try {
      const others: [string, number][] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k?.startsWith(LOCAL) && k !== LOCAL + id) others.push([k, readLocal(k.slice(LOCAL.length))?.dirty ? 1 : 0]);
      }
      others
        .sort((a, b) => a[1] - b[1])
        .slice(0, Math.ceil(others.length / 2))
        .forEach(([k]) => localStorage.removeItem(k));
      localStorage.setItem(LOCAL + id, raw);
      return true;
    } catch {
      return false;
    }
  }
}

/** Правки дошли до сервера (версия rev): в браузере они больше не «недошедшие» */
export function markLocalSaved(id: string, rev: number, state: string) {
  writeLocal(id, rev, false, state);
}

export function dropLocal(id: string) {
  try {
    localStorage.removeItem(LOCAL + id);
  } catch {
    // хранилище недоступно — и так пусто
  }
}

/* ——— Сервер ——— */

const url = (id: string) => `/api/project/${encodeURIComponent(id)}`;

/**
 * Правки с сервера: { rev, state } — есть; null — правок нет (200 без записи); "error" — не узнали (сеть, сбой
 * базы). Короткие сбои переждём: два повтора
 */
export async function readServer(id: string): Promise<{ rev: number; state: unknown } | null | "error"> {
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(url(id), { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as { rev?: unknown; state?: unknown };
        return isNum(data.rev) && data.rev > 0 && data.state ? { rev: data.rev, state: data.state } : null;
      }
      if (res.status < 500 && res.status !== 429) break; // 400, 401: повтор не поможет
    } catch {
      // сеть — повторим
    }
    await new Promise((r) => setTimeout(r, 500 * (i + 1)));
  }
  return "error";
}

export type WriteResult =
  | { kind: "ok"; rev: number }
  /** На сервере другая версия (state null — её удалили) */
  | { kind: "conflict"; rev: number; state: unknown }
  /** fatal — повтор не поможет (слишком большой проект, вышли из аккаунта) */
  | { kind: "error"; fatal: boolean };

/** keepalive — из pagehide: запрос доживёт после закрытия вкладки (браузер пускает так до 64 КБ тела) */
export async function writeServer(id: string, base: number, state: string, keepalive = false): Promise<WriteResult> {
  const body = `{"base":${base},"state":${state}}`;
  if (keepalive && body.length > 60_000) return { kind: "error", fatal: false }; // дошлём при следующем открытии
  try {
    const res = await fetch(url(id), { method: "PUT", headers: { "Content-Type": "application/json" }, body, keepalive });
    const data = (await res.json().catch(() => null)) as { rev?: unknown; state?: unknown } | null;
    if (res.ok && isNum(data?.rev)) return { kind: "ok", rev: data.rev };
    if (res.status === 409 && data && isNum(data.rev)) return { kind: "conflict", rev: data.rev, state: data.state ?? null };
    return { kind: "error", fatal: res.status === 400 || res.status === 401 || res.status === 413 };
  } catch {
    return { kind: "error", fatal: false };
  }
}

/** Проект удалили — правки больше не нужны ни на сервере, ни в браузере */
export function dropProject(id: string) {
  dropLocal(id);
  fetch(url(id), { method: "DELETE" }).catch(() => {});
}

/** Правки на сервере узнать не удалось — проект не открываем: пустой затёр бы их первой же правкой */
export class RestoreError extends Error {}

/**
 * Что открыть. base — версия сервера, поверх которой дальше сохраняем; push — в браузере недошедшие правки
 * поверх той же версии (или на сервере их нет совсем): дошлём. null — правок нет нигде (новый проект)
 */
export async function restoreProject(id: string): Promise<{ state: SavedProject; base: number; push: boolean } | null> {
  const local = readLocal(id);
  const server = await readServer(id);
  if (server === "error") throw new RestoreError("restore");
  const l = local ? cleanProject(local.state) : null;
  const s = server ? cleanProject(server.state) : null;
  if (server && s) {
    // Недошедшие правки этого браузера — поверх той же версии сервера: они новее. Иначе новее серверное
    if (local && l && local.dirty && local.base === server.rev) return { state: l, base: server.rev, push: true };
    return { state: s, base: server.rev, push: false };
  }
  // На сервере правок нет (не успели дойти, убрали за давностью) — есть в браузере: досылаем как новые
  return l ? { state: l, base: 0, push: true } : null;
}
