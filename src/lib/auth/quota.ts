import "server-only";

import { getDatabase, withTransaction } from "@/lib/db/sqlite";
import { findUserById } from "@/lib/auth/users";
import { getDailyFreeGenerationLimit } from "@/lib/storage";

/**
 * Daily generation quota per user, stored in `generations(user_id, day, count)`.
 * The day boundary is China time (UTC+8), as the previous IP-based limit used.
 *
 * Every AI entry point draws from this one counter. Text generation is charged
 * per request; work that belongs to one piece of content (a book's illustrations,
 * a draft's page descriptions, narration) passes a `scope` so the same unit is
 * only charged once per day no matter how many pages are rendered.
 */
const CHINA_TIME_OFFSET_MS = 8 * 60 * 60 * 1000;

export function currentQuotaDay(now = Date.now()) {
  return new Date(now + CHINA_TIME_OFFSET_MS).toISOString().slice(0, 10);
}

export function getUserDailyLimit(user: { dailyLimit: number | null }) {
  return user.dailyLimit ?? getDailyFreeGenerationLimit();
}

/**
 * Charge scopes for entries that bill once per day instead of once per request.
 * Keep them here so the routes and the admin console describe the same units.
 */
export const quotaScopes = {
  /** One book's illustration set, including later pages and redraws. */
  storyIllustrations: (storyId: string) => `illustration:story:${storyId}`,
  /** One draft's illustration set in the book editor. */
  draftIllustrations: (draftId: string) => `illustration:draft:${draftId}`,
  /** Read-aloud synthesis; a day of listening to any book counts once. */
  narration: "narration",
  /** Page descriptions and board (storyboard) regeneration for one draft. */
  draftEditing: (draftId: string) => `edit:draft:${draftId}`,
  /** Board regeneration for one imported story text. */
  storyTextEditing: (storyTextId: string) => `edit:story-text:${storyTextId}`,
} as const;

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
  /** False when a scoped charge was already paid today, so this call is free. */
  charged: boolean;
  limit: number;
  remaining: number;
  release: () => Promise<void>;
};

/**
 * Reserves one generation; `release()` gives it back when generation fails.
 *
 * With `scope`, the same user/day/scope pair is only charged once: later pages
 * of the same book succeed without consuming the quota again, even if the quota
 * is already exhausted.
 */
export function reserveGeneration(
  user: { id: string; dailyLimit: number | null },
  options: { scope?: string } = {},
): QuotaReservation {
  const limit = getUserDailyLimit(user);
  const day = currentQuotaDay();
  const scope = options.scope;
  const result = withTransaction((db) => {
    if (scope) {
      const charged = db
        .prepare(
          "SELECT 1 FROM generation_charges WHERE user_id = ? AND day = ? AND scope = ?",
        )
        .get(user.id, day, scope);
      if (charged) {
        const row = db
          .prepare("SELECT count FROM generations WHERE user_id = ? AND day = ?")
          .get(user.id, day) as { count: number } | undefined;
        return { success: true, charged: false, used: row?.count ?? 0 };
      }
    }
    const row = db
      .prepare("SELECT count FROM generations WHERE user_id = ? AND day = ?")
      .get(user.id, day) as { count: number } | undefined;
    const used = row?.count ?? 0;
    if (used >= limit) return { success: false, charged: false, used };
    db.prepare(
      `INSERT INTO generations (user_id, day, count) VALUES (?, ?, 1)
       ON CONFLICT(user_id, day) DO UPDATE SET count = count + 1`,
    ).run(user.id, day);
    if (scope) {
      db.prepare(
        "INSERT INTO generation_charges (user_id, day, scope, created_at) VALUES (?, ?, ?, ?)",
      ).run(user.id, day, scope, new Date().toISOString());
    }
    return { success: true, charged: true, used: used + 1 };
  });

  let released = false;
  return {
    success: result.success,
    charged: result.charged,
    limit,
    remaining: Math.max(0, limit - result.used),
    release: async () => {
      if (!result.success || !result.charged || released) return;
      released = true;
      withTransaction((db) => {
        if (scope) {
          db.prepare(
            "DELETE FROM generation_charges WHERE user_id = ? AND day = ? AND scope = ?",
          ).run(user.id, day, scope);
        }
        db.prepare(
          "UPDATE generations SET count = MAX(count - 1, 0) WHERE user_id = ? AND day = ?",
        ).run(user.id, day);
      });
    },
  };
}

export const QUOTA_EXHAUSTED_MESSAGE = (limit: number) =>
  `今日生成额度（${limit} 次）已用完，请明天再试。`;

/**
 * Same as `reserveGeneration`, for routes that only carry the user id.
 * Unknown ids are rejected rather than treated as "no limit".
 */
export function reserveGenerationForUser(
  userId: string,
  options: { scope?: string } = {},
): QuotaReservation {
  const user = findUserById(userId);
  if (!user) {
    return {
      success: false,
      charged: false,
      limit: 0,
      remaining: 0,
      release: async () => undefined,
    };
  }
  return reserveGeneration({ id: user.id, dailyLimit: user.daily_limit }, options);
}
