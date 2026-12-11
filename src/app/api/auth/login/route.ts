import { NextResponse } from "next/server";
import { allowIpRequest } from "@/lib/request-rate-limit";
import {
  SESSION_COOKIE,
  sessionCookieOptions,
  signIn,
} from "@/lib/auth/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store, max-age=0" };

export async function POST(request: Request) {
  const allowed = await allowIpRequest(request, {
    limit: 10,
    window: "1 m",
    windowMs: 60_000,
    prefix: "auth-login",
  });
  if (!allowed) {
    return NextResponse.json(
      { error: "登录尝试过于频繁，请一分钟后再试。" },
      { status: 429, headers: NO_STORE },
    );
  }

  const body = (await request.json().catch(() => null)) as {
    username?: unknown;
    password?: unknown;
  } | null;
  const username = typeof body?.username === "string" ? body.username : "";
  const password = typeof body?.password === "string" ? body.password : "";
  if (!username.trim() || !password) {
    return NextResponse.json(
      { error: "请输入用户名和密码。" },
      { status: 400, headers: NO_STORE },
    );
  }

  const result = await signIn(username, password);
  if (!result) {
    return NextResponse.json(
      { error: "用户名或密码不正确。" },
      { status: 401, headers: NO_STORE },
    );
  }

  const response = NextResponse.json({ user: result.user }, { headers: NO_STORE });
  response.cookies.set(
    SESSION_COOKIE,
    result.token,
    sessionCookieOptions(request, result.maxAgeSeconds),
  );
  return response;
}