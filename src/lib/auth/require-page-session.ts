import "server-only";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { buildLoginPath } from "@/lib/auth/return-to";
import { SESSION_COOKIE, resolveSessionToken } from "@/lib/auth/session";

/**
 * Exact session check for private page segments (Node runtime). Middleware
 * only checks that a cookie exists; this rejects expired, revoked, forged and
 * disabled-user cookies before any private page renders.
 */
export async function requirePageSession(fallbackPath: string) {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const user = token ? resolveSessionToken(token) : null;
  if (user) return user;
  const requested = (await headers()).get("x-storybloom-path") || fallbackPath;
  redirect(buildLoginPath(requested));
}