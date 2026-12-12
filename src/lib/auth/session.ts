import "server-only";

import crypto from "node:crypto";
import { getDatabase, nowIso, withTransaction } from "@/lib/db/sqlite";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { findUserByUsername, type UserRow } from "@/lib/auth/users";
import { applyStoredSettings } from "@/lib/admin/app-settings";
import { applyAiConnections } from "@/lib/admin/ai-settings";

/**
 * Server-side sessions. The cookie holds a random token; the database stores
 * only sha256(token), so a copied database file cannot be replayed as a login.
 * Logout, password reset and disabling a user delete rows, which revokes the
 * cookie immediately.
 */
export const SESSION_COOKIE = "sb_session";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const LAST_SEEN_REFRESH_MS = 10 * 60 * 1000;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export type AuthenticatedUser = {
  id: string;
  username: string;
  displayName: string | null;
  dailyLimit: number | null;
};

export class AuthenticationError extends Error {
  readonly status = 401;

  constructor(message = "登录状态已失效，请重新登录后再试。") {
    super(message);
    this.name = "AuthenticationError";
  }
}

function hashToken(token: string) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function readCookie(request: Request, name: string) {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() === name) {
      return decodeURIComponent(part.slice(separator + 1).trim());
    }
  }
  return null;
}

/** Kept for callers that accepted a Bearer token; the session token also works there. */
export function getBearerToken(request: Request) {
  const authorization = request.headers.get("authorization")?.trim();
  if (!authorization) return null;
  const match = /^Bearer\s+(.+)$/i.exec(authorization);
  return match?.[1]?.trim() || null;
}

export function getSessionToken(request: Request) {
  const token = readCookie(request, SESSION_COOKIE);
  return token && TOKEN_PATTERN.test(token) ? token : null;
}

type SessionLookup = {
  user_id: string;
  expires_at: string;
  last_seen_at: string;
  username: string;
  display_name: string | null;
  daily_limit: number | null;
  disabled: number;
};

export function resolveSessionToken(token: string): AuthenticatedUser | null {
  if (!TOKEN_PATTERN.test(token)) return null;
  const tokenHash = hashToken(token);
  const db = getDatabase();
  const row = db
    .prepare(
      `SELECT s.user_id, s.expires_at, s.last_seen_at, u.username, u.display_name, u.daily_limit, u.disabled
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`,
    )
    .get(tokenHash) as SessionLookup | undefined;
  if (!row) return null;
  const now = Date.now();
  if (row.disabled || Date.parse(row.expires_at) <= now) {
    db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
    return null;
  }
  if (now - Date.parse(row.last_seen_at) > LAST_SEEN_REFRESH_MS) {
    db.prepare("UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?").run(
      nowIso(),
      tokenHash,
    );
  }
  return {
    id: row.user_id,
    username: row.username,
    displayName: row.display_name,
    dailyLimit: row.daily_limit,
  };
}

// One request object maps to one lookup, so repeated checks in the same
// handler do not hit the database again.
const requestCache = new WeakMap<Request, AuthenticatedUser | null>();

export async function getAuthenticatedUser(
  request: Request,
): Promise<AuthenticatedUser | null> {
  if (requestCache.has(request)) return requestCache.get(request)!;
  // Every provider-spending route authenticates first, so this is the point
  // where admin-edited model settings are guaranteed to be in process.env.
  applyStoredSettings();
  applyAiConnections();
  const token = getSessionToken(request);
  const user = token ? resolveSessionToken(token) : null;
  requestCache.set(request, user);
  return user;
}

export async function requireAuthenticatedUser(
  request: Request,
): Promise<AuthenticatedUser> {
  const user = await getAuthenticatedUser(request);
  if (!user) throw new AuthenticationError();
  return user;
}

let dummyHash: Promise<string> | null = null;

export async function signIn(username: string, password: string) {
  const user: UserRow | undefined = findUserByUsername(username);
  // Run the hash even for unknown users so response time does not reveal
  // which usernames exist.
  dummyHash ||= hashPassword(crypto.randomBytes(16).toString("hex"));
  const valid = await verifyPassword(password, user?.password_hash || (await dummyHash));
  if (!user || !valid || user.disabled) return null;
  const token = crypto.randomBytes(32).toString("base64url");
  const now = new Date();
  withTransaction((db) => {
    db.prepare("DELETE FROM sessions WHERE user_id = ? AND expires_at <= ?").run(
      user.id,
      now.toISOString(),
    );
    db.prepare(
      `INSERT INTO sessions (token_hash, user_id, expires_at, created_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(
      hashToken(token),
      user.id,
      new Date(now.getTime() + SESSION_TTL_MS).toISOString(),
      now.toISOString(),
      now.toISOString(),
    );
  });
  return {
    token,
    maxAgeSeconds: Math.floor(SESSION_TTL_MS / 1000),
    user: {
      id: user.id,
      username: user.username,
      displayName: user.display_name,
      dailyLimit: user.daily_limit,
    } satisfies AuthenticatedUser,
  };
}

export function signOut(token: string | null) {
  if (!token) return;
  getDatabase()
    .prepare("DELETE FROM sessions WHERE token_hash = ?")
    .run(hashToken(token));
}

/**
 * Secure is set whenever the browser reached us over HTTPS. Behind a reverse
 * proxy (1Panel/OpenResty) Node itself sees plain HTTP, so the forwarded
 * protocol header decides; plain-HTTP local runs keep working without it.
 */
export function isSecureRequest(request: Request) {
  const forwarded = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  if (forwarded) return forwarded === "https";
  return new URL(request.url).protocol === "https:";
}

export function sessionCookieOptions(request: Request, maxAgeSeconds: number) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: isSecureRequest(request),
    path: "/",
    maxAge: maxAgeSeconds,
  };
}