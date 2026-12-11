import "server-only";

const LOCAL_WINDOW_MS = 60 * 1000;
const LOCAL_MAX_REQUESTS = 30;
const MAX_TRACKED_IDENTIFIERS = 5_000;

/**
 * Audio endpoint limiting for the single-container deployment: one replica, so
 * an in-process fixed window is enough (see request-rate-limit.ts for the same
 * reasoning).
 */
const localAttempts = new Map<string, { count: number; resetAt: number }>();

export async function checkAudioRateLimit(identifier: string) {
  const now = Date.now();
  const current = localAttempts.get(identifier);

  if (!current || current.resetAt <= now) {
    localAttempts.set(identifier, {
      count: 1,
      resetAt: now + LOCAL_WINDOW_MS,
    });
    if (localAttempts.size > MAX_TRACKED_IDENTIFIERS) {
      for (const [key, value] of localAttempts) {
        if (value.resetAt <= now) localAttempts.delete(key);
      }
    }
    return { success: true, retryAfterSeconds: 0 };
  }

  current.count += 1;

  return {
    success: current.count <= LOCAL_MAX_REQUESTS,
    retryAfterSeconds: Math.max(1, Math.ceil((current.resetAt - now) / 1000)),
  };
}