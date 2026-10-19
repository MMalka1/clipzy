import "server-only";
import { randomInt } from "node:crypto";
import { normalizeInvite } from "./attribution";
import { addInviteReward, changePlan, hasPaid, hit, inviteCodeFor, inviteStats, inviterByCode, markInvitePaid, recordEvent } from "./db";
import type { PlanTerm } from "./db";

/**
 * «Приведи друга»: приглашать может только тот, кто хоть раз оплатил Pro или Studio (и создатель сервиса), —
 * и только ОДНОГО друга (так решил владелец 2026-10-19). Личная ссылка /i/<код> — в профиле. Друг
 * зарегистрировался по ней — обоим день Pro (у кого уже Pro или Studio — день к сроку). После этого ссылка
 * больше не работает. От регистраций пачкой с одного адреса — не больше INVITES_PER_IP в сутки
 */
export const BONUS_DAYS = 1;
export const MAX_FRIENDS = 1;
const INVITES_PER_IP = 2;
const DAY = 86400_000;
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

const makeCode = () => Array.from({ length: 7 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");

/** Может ли человек приглашать: оплатил тариф хоть раз или он создатель. */
export async function canInvite(userId: string, plan: string | null | undefined) {
  return plan === "creator" || (await hasPaid(userId));
}

/** Для профиля: можно ли приглашать, ссылка (только если можно) и использовано ли приглашение. */
export async function myInvite(userId: string, plan: string | null | undefined) {
  const stats = await inviteStats(userId);
  const base = { ...stats, max: MAX_FRIENDS, bonus: BONUS_DAYS, used: stats.friends >= MAX_FRIENDS };
  if (!(await canInvite(userId, plan))) return { ...base, allowed: false, code: null };
  return { ...base, allowed: true, code: base.used ? null : await inviteCodeFor(userId, makeCode) };
}

/** Для баннера: чей это код (имя пригласившего) — если приглашение ещё действует. */
export async function inviteInfo(raw: unknown): Promise<{ name: string } | null> {
  const code = normalizeInvite(raw);
  const who = code ? await inviterByCode(code) : null;
  if (!who || !(await canInvite(who.id, who.plan))) return null;
  if ((await inviteStats(who.id)).friends >= MAX_FRIENDS) return null;
  return { name: who.name };
}

/**
 * Бонусный день: у кого действует платный план со сроком — день к сроку (тот же план); у Free и у кого
 * срок вышел — Pro на день; создателя и план без срока не трогаем (продлевать нечего)
 */
export function bonusTerm(cur: PlanTerm, days = BONUS_DAYS, now = Date.now()): PlanTerm | null {
  if (cur.plan === "creator") return null;
  const active = cur.plan !== "free" && (!cur.until || cur.until.getTime() > now);
  if (active && !cur.until) return null;
  if (active) return { plan: cur.plan, until: new Date(cur.until!.getTime() + days * DAY) };
  return { plan: "pro", until: new Date(now + days * DAY) };
}

export type InviteResult = "ok" | "unknown" | "self" | "anon" | "notPaid" | "used" | "tooMany" | "already";

/** Новый аккаунт пришёл по приглашению: по дню обоим, если приглашение ещё действует. */
export async function redeemInvite(
  friend: { id: string; isAnonymous?: boolean | null; source?: string | null },
  raw: unknown,
  ip?: string,
): Promise<InviteResult> {
  if (friend.isAnonymous) return "anon";
  const code = normalizeInvite(raw);
  const inviter = code ? await inviterByCode(code) : null;
  if (!inviter) return "unknown";
  if (inviter.id === friend.id) return "self";
  if (!(await canInvite(inviter.id, inviter.plan))) return "notPaid";
  if ((await inviteStats(inviter.id)).friends >= MAX_FRIENDS) return "used";
  if (ip && !(await hit(`invite:ip:${ip}`, INVITES_PER_IP, 86400))) return "tooMany";
  if (!(await addInviteReward(friend.id, inviter.id))) return "already";
  // Два друга одновременно: строку записали оба — второму ничего (проверяем ещё раз уже после записи)
  if ((await inviteStats(inviter.id)).friends > MAX_FRIENDS) return "used";

  await changePlan(friend.id, (cur) => bonusTerm(cur));
  await changePlan(inviter.id, (cur) => bonusTerm(cur));
  await markInvitePaid(friend.id);
  await recordEvent("invite", friend.id, friend.source ?? null).catch((e) => console.error("[invite] событие не записано:", e));
  return "ok";
}
