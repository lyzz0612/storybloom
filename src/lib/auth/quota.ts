import "server-only";

import { getDatabase, withTransaction } from "@/lib/db/sqlite";
import { findUserById } from "@/lib/auth/users";
import { getDailyFreeGenerationLimit } from "@/lib/storage";

/**
 * Daily generation quota per user, stored in `generations(user_id, day, count)`.
 * The day boundary is China time (UTC+8), as the previous IP-based limit used.
 *
 * Every AI entry point shares this one counter and each request costs one unit:
 * one story generation, one illustration, one narration synthesis, one page
 * description or board rebuild. `limit <= 0` means unlimited, so accounts
 * without a personal limit are never rejected.
 */
const CHINA_TIME_OFFSET_MS = 8 * 60 * 60 * 1000;

export function currentQuotaDay(now = Date.now()) {
  return new Date(now + CHINA_TIME_OFFSET_MS).toISOString().slice(0, 10);
}

/** 0 (or a negative value) means "no daily limit". */
export function getUserDailyLimit(user: { dailyLimit: number | null }) {
  return user.dailyLimit ?? getDailyFreeGenerationLimit();
}

export function isUnlimited(limit: number) {
  return limit <= 0;
}

export type RemainingGenerations = {
  limit: number;
  used: number;
  /** `null` when the account has no daily limit. */
  remaining: number | null;
};

export function getRemainingGenerations(user: { id: string; dailyLimit: number | null }): RemainingGenerations {
  const limit = getUserDailyLimit(user);
  const row = getDatabase()
    .prepare("SELECT count FROM generations WHERE user_id = ? AND day = ?")
    .get(user.id, currentQuotaDay()) as { count: number } | undefined;
  const used = row?.count ?? 0;
  return { limit, used, remaining: isUnlimited(limit) ? null : Math.max(0, limit - used) };
}

export type QuotaReservation = {
  success: boolean;
  /** 0 when unlimited. */
  limit: number;
  /** `null` when unlimited. */
  remaining: number | null;
  release: () => Promise<void>;
};

/**
 * Reserves one generation; `release()` gives it back when generation fails.
 * Unlimited accounts always succeed without ever being rejected.
 */
export function reserveGeneration(
  user: { id: string; dailyLimit: number | null },
): QuotaReservation {
  const limit = getUserDailyLimit(user);
  const day = currentQuotaDay();
  const result = withTransaction((db) => {
    const row = db
      .prepare("SELECT count FROM generations WHERE user_id = ? AND day = ?")
      .get(user.id, day) as { count: number } | undefined;
    const used = row?.count ?? 0;
    if (!isUnlimited(limit) && used >= limit) return { success: false, used };
    db.prepare(
      `INSERT INTO generations (user_id, day, count) VALUES (?, ?, 1)
       ON CONFLICT(user_id, day) DO UPDATE SET count = count + 1`,
    ).run(user.id, day);
    return { success: true, used: used + 1 };
  });

  let released = false;
  return {
    success: result.success,
    limit,
    remaining: isUnlimited(limit) ? null : Math.max(0, limit - result.used),
    release: async () => {
      if (!result.success || released) return;
      released = true;
      getDatabase()
        .prepare(
          "UPDATE generations SET count = MAX(count - 1, 0) WHERE user_id = ? AND day = ?",
        )
        .run(user.id, day);
    },
  };
}

export const QUOTA_EXHAUSTED_MESSAGE = (limit: number) =>
  `今日生成额度（${limit} 次）已用完，请明天再试。`;

/**
 * Same as `reserveGeneration`, for routes that only carry the user id.
 * Unknown ids are rejected rather than treated as "no limit".
 */
export function reserveGenerationForUser(userId: string): QuotaReservation {
  const user = findUserById(userId);
  if (!user) {
    return { success: false, limit: 0, remaining: null, release: async () => undefined };
  }
  return reserveGeneration({ id: user.id, dailyLimit: user.daily_limit });
}
