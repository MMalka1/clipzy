import "server-only";
import { randomInt } from "node:crypto";
import { normalizeInvite } from "./attribution";
import { addInviteReward, changePlan, hit, inviteCodeFor, inviteStats, inviterByCode, markInvitePaid, paidInvitesSince, recordEvent } from "./db";
import type { PlanTerm } from "./db";

/**
 * «Приведи друга»: у каждого зарегистрированного — личная ссылка /i/<код>. Друг зарегистрировался по ней —
 * обоим день Pro (у кого уже Pro или Studio — день к сроку). Почта при регистрации не подтверждается,
 * поэтому от накрутки фейковыми аккаунтами: с одного адреса — не больше INVITES_PER_IP за сутки,
 * пригласившему — не больше FRIENDS_PER_MONTH дней за 30 дней (друг свой день получает и сверх лимита).
 */
export const BONUS_DAYS = 1;
export const FRIENDS_PER_MONTH = 10;
const INVITES_PER_IP = 2;
const DAY = 86400_000;
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

const makeCode = () => Array.from({ length: 7 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");

/** Код и счётчики для профиля. */
export async function myInvite(userId: string) {
  const [code, stats] = await Promise.all([inviteCodeFor(userId, makeCode), inviteStats(userId)]);
  return { code, ...stats, perMonth: FRIENDS_PER_MONTH, bonus: BONUS_DAYS };
}

/** Для баннера: чей это код (имя пригласившего) или null. */
export async function inviteInfo(raw: unknown): Promise<{ name: string } | null> {
  const code = normalizeInvite(raw);
  const who = code ? await inviterByCode(code) : null;
  return who ? { name: who.name } : null;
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

export type InviteResult = "ok" | "unknown" | "self" | "anon" | "tooMany" | "already";

/** Новый аккаунт пришёл по приглашению: дни ему и (в пределах лимита) пригласившему. */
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
  if (ip && !(await hit(`invite:ip:${ip}`, INVITES_PER_IP, 86400))) return "tooMany";
  if (!(await addInviteReward(friend.id, inviter.id))) return "already";

  await changePlan(friend.id, (cur) => bonusTerm(cur));
  const paid = await paidInvitesSince(inviter.id, new Date(Date.now() - 30 * DAY));
  if (paid < FRIENDS_PER_MONTH) {
    await changePlan(inviter.id, (cur) => bonusTerm(cur));
    await markInvitePaid(friend.id);
  }
  await recordEvent("invite", friend.id, friend.source ?? null).catch((e) => console.error("[invite] событие не записано:", e));
  return "ok";
}
