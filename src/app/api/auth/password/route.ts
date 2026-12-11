import { NextResponse } from "next/server";
import { verifyPassword } from "@/lib/auth/password";
import {
  SESSION_COOKIE,
  sessionCookieOptions,
  signIn,
  getAuthenticatedUser,
} from "@/lib/auth/session";
import { UserInputError, findUserById, resetUserPassword } from "@/lib/auth/users";
import { allowIpRequest } from "@/lib/request-rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store, max-age=0" };

/**
 * Self-service password change. Changing the password revokes every session of
 * the user; this device gets a fresh session so it stays signed in.
 */
export async function POST(request: Request) {
  const user = await getAuthenticatedUser(request);
  if (!user) {
    return NextResponse.json({ error: "请先登录。" }, { status: 401, headers: NO_STORE });
  }
  const allowed = await allowIpRequest(request, {
    limit: 10,
    window: "1 m",
    windowMs: 60_000,
    prefix: "auth-password",
    identifier: user.id,
  });
  if (!allowed) {
    return NextResponse.json(
      { error: "操作过于频繁，请一分钟后再试。" },
      { status: 429, headers: NO_STORE },
    );
  }

  const body = (await request.json().catch(() => null)) as {
    currentPassword?: unknown;
    password?: unknown;
  } | null;
  const currentPassword = typeof body?.currentPassword === "string" ? body.currentPassword : "";
  const password = typeof body?.password === "string" ? body.password : "";

  const row = findUserById(user.id);
  if (!row || !(await verifyPassword(currentPassword, row.password_hash))) {
    return NextResponse.json(
      { error: "当前密码不正确。" },
      { status: 400, headers: NO_STORE },
    );
  }

  try {
    await resetUserPassword(user.id, password);
  } catch (error) {
    if (error instanceof UserInputError) {
      return NextResponse.json({ error: error.message }, { status: 400, headers: NO_STORE });
    }
    throw error;
  }

  const response = NextResponse.json({ ok: true }, { headers: NO_STORE });
  const fresh = await signIn(row.username, password);
  if (fresh) {
    response.cookies.set(
      SESSION_COOKIE,
      fresh.token,
      sessionCookieOptions(request, fresh.maxAgeSeconds),
    );
  }
  return response;
}