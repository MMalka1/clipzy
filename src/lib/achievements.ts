import "server-only";
import type { Award } from "@/components/Avatar";
import { eventCounts, inviteStats } from "./db";

/**
 * Наклейки за достижения (Avatar.tsx, award): считаем по событиям воронки и приглашениям.
 *  first  — собран первый клип (событие export);
 *  ten    — собрано 10 клипов;
 *  cinema — собран клип в стиле «Кино» (событие cinema);
 *  friend — по приглашению пришёл друг (invite_rewards, день начислен).
 * События пишет браузер (/api/track) — накрутить можно, но наклейка — только украшение профиля
 */
export const TEN_CLIPS = 10;

export async function achievements(userId: string): Promise<Award[]> {
  const [ev, inv] = await Promise.all([eventCounts(userId, ["export", "cinema"]), inviteStats(userId)]);
  const out: Award[] = [];
  if ((ev.export ?? 0) >= 1) out.push("first");
  if ((ev.export ?? 0) >= TEN_CLIPS) out.push("ten");
  if (inv.days >= 1) out.push("friend");
  if ((ev.cinema ?? 0) >= 1) out.push("cinema");
  return out;
}

/** Для профиля: открытые достижения и сколько клипов уже собрано (прогресс к «10 клипам»). */
export async function achievementsFull(userId: string) {
  const [awards, ev] = await Promise.all([achievements(userId), eventCounts(userId, ["export"])]);
  return { awards, clips: ev.export ?? 0, ten: TEN_CLIPS };
}
