import "server-only";

import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { isSecureRequest } from "@/lib/auth/session";

/**
 * Admin access is a single password from the environment. The cookie value is
 * HMAC(ADMIN_COOKIE_SECRET, ADMIN_PASSWORD): changing either variable and
 * restarting invalidates every existing admin cookie without a session table.
 * The admin is not a row in `users`, and the user session cookie never grants
 * admin access (and vice versa).
 */
export const ADMIN_COOKIE = "sb_admin";
const ADMIN_MAX_AGE_SECONDS = 12 * 60 * 60;
const MIN_PASSWORD_LENGTH = 8;

export class AdminAuthError extends Error {
  readonly status: number;

  constructor(message = "请先登录后台。", status = 401) {
    super(message);
    this.name = "AdminAuthError";
    this.status = status;
  }
}

export function getAdminConfig() {
  const password = process.env.ADMIN_PASSWORD || "";
  const secret = process.env.ADMIN_COOKIE_SECRET || "";
  return {
    configured: password.length >= MIN_PASSWORD_LENGTH && secret.length >= 16,
    password,
    secret,
  };
}

function expectedCookie() {
  const { configured, password, secret } = getAdminConfig();
  if (!configured) return null;
  return crypto.createHmac("sha256", secret).update(`admin:${password}`).digest("base64url");
}

function safeEqual(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function readCookie(request: Request, name: string) {
  for (const part of (request.headers.get("cookie") || "").split(";")) {
    const separator = part.indexOf("=");
    if (separator > 0 && part.slice(0, separator).trim() === name) {
      return decodeURIComponent(part.slice(separator + 1).trim());
    }
  }
  return null;
}

export function isAdminRequest(request: Request) {
  const expected = expectedCookie();
  const actual = readCookie(request, ADMIN_COOKIE);
  return Boolean(expected && actual && safeEqual(actual, expected));
}

export function requireAdmin(request: Request) {
  if (!getAdminConfig().configured) {
    throw new AdminAuthError("后台未配置：请设置 ADMIN_PASSWORD（至少 8 位）与 ADMIN_COOKIE_SECRET（至少 16 位）。", 503);
  }
  if (!isAdminRequest(request)) throw new AdminAuthError();
}

export function verifyAdminPassword(candidate: string) {
  const { configured, password } = getAdminConfig();
  return configured && typeof candidate === "string" && safeEqual(candidate, password);
}

export function setAdminCookie(response: NextResponse, request: Request) {
  const value = expectedCookie();
  if (!value) return response;
  response.cookies.set(ADMIN_COOKIE, value, {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecureRequest(request),
    path: "/",
    maxAge: ADMIN_MAX_AGE_SECONDS,
  });
  return response;
}

export function clearAdminCookie(response: NextResponse, request: Request) {
  response.cookies.set(ADMIN_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecureRequest(request),
    path: "/",
    maxAge: 0,
  });
  return response;
}

export const ADMIN_NO_STORE = { "Cache-Control": "private, no-store, max-age=0" };

export function adminErrorResponse(error: unknown) {
  if (error instanceof AdminAuthError) {
    return NextResponse.json({ error: error.message }, { status: error.status, headers: ADMIN_NO_STORE });
  }
  if (error instanceof Error && error.name === "UserInputError") {
    return NextResponse.json({ error: error.message }, { status: 400, headers: ADMIN_NO_STORE });
  }
  console.error("[admin] request failed", error);
  return NextResponse.json({ error: "操作失败，请稍后再试。" }, { status: 500, headers: ADMIN_NO_STORE });
}