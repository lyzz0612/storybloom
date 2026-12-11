import crypto from "node:crypto";

type LocalAttempt = { count: number; resetAt: number };

type RateLimitOptions = {
  limit: number;
  window: `${number} ${"s" | "m" | "h" | "d"}`;
  windowMs: number;
  prefix: string;
  identifier?: string;
};

/**
 * Per-IP request limiting for the single-container deployment.
 *
 * There is no shared cache any more, so the window lives in process memory.
 * That is correct while the deployment runs one replica (enforced by the data
 * directory lock in docker/boot.cjs); a restart resets the window, which only
 * means the first requests after a deploy are more permissive.
 */
const localAttempts = new Map<string, LocalAttempt>();
const MAX_LOCAL_IDENTIFIERS = 10_000;

export function getClientIp(request: Request) {
  return (
    request.headers.get("cf-connecting-ip")?.trim() ||
    request.headers.get("x-real-ip")?.trim() ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "anonymous"
  );
}

export function createRequestRateLimitIdentifier(ip: string, scope?: string) {
  const identifierSource = scope ? `${ip}|scope:${scope}` : ip;
  return crypto.createHash("sha256").update(identifierSource).digest("hex");
}

export async function allowIpRequest(request: Request, options: RateLimitOptions) {
  const ip = getClientIp(request);
  const identifier = createRequestRateLimitIdentifier(ip, options.identifier);
  const key = `${options.prefix}:${identifier}`;
  const now = Date.now();

  if (localAttempts.size >= MAX_LOCAL_IDENTIFIERS) {
    for (const [attemptKey, attempt] of localAttempts) {
      if (attempt.resetAt <= now) localAttempts.delete(attemptKey);
    }
  }

  const current = localAttempts.get(key);
  if (!current || current.resetAt <= now) {
    localAttempts.set(key, { count: 1, resetAt: now + options.windowMs });
    return true;
  }

  current.count += 1;
  return current.count <= options.limit;
}