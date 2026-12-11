import "server-only";

import { getDatabase, withTransaction } from "@/lib/db/sqlite";
import { getDailyFreeGenerationLimit } from "@/lib/storage";

/**
 * Daily generation quota per user, stored in `generations(user_id, day, count)`.
 * The day boundary is China time (UTC+8), as the previous IP-based limit used.
 */
const CHINA_TIME_OFFSET_MS = 8 * 60 * 60 * 1000;

export function currentQuotaDay(now = Date.now()) {
  return new Date(now + CHINA_TIME_OFFSET_MS).toISOString().slice(0, 10);
}

export function getUserDailyLimit(user: { dailyLimit: number | null }) {
  return user.dailyLimit ?? getDailyFreeGenerationLimit();
}

export function getRemainingGenerations(user: { id: string; dailyLimit: number | null }) {
  const limit = getUserDailyLimit(user);
  const row = getDatabase()
    .prepare("SELECT count FROM generations WHERE user_id = ? AND day = ?")
    .get(user.id, currentQuotaDay()) as { count: number } | undefined;
  const used = row?.count ?? 0;
  return { limit, used, remaining: Math.max(0, limit - used) };
}

export type QuotaReservation = {
  success: boolean;
  limit: number;
  remaining: number;
  release: () => Promise<void>;
};

/** Reserves one generation; `release()` gives it back when generation fails. */
export function reserveGeneration(user: { id: string; dailyLimit: number | null }): QuotaReservation {
  const limit = getUserDailyLimit(user);
  const day = currentQuotaDay();
  const result = withTransaction((db) => {
    const row = db
      .prepare("SELECT count FROM generations WHERE user_id = ? AND day = ?")
      .get(user.id, day) as { count: number } | undefined;
    const used = row?.count ?? 0;
    if (used >= limit) return { success: false, used };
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
    remaining: Math.max(0, limit - result.used),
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