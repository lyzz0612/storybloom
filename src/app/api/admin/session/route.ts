import { NextResponse } from "next/server";
import {
  ADMIN_NO_STORE,
  clearAdminCookie,
  getAdminConfig,
  isAdminRequest,
  setAdminCookie,
  verifyAdminPassword,
} from "@/lib/admin/admin-session";
import { allowIpRequest } from "@/lib/request-rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const failures = new Map<string, { count: number; until: number }>();

export async function GET(request: Request) {
  return NextResponse.json(
    { configured: getAdminConfig().configured, authenticated: isAdminRequest(request) },
    { headers: ADMIN_NO_STORE },
  );
}

/** Admin login; rate-limited per IP with an increasing delay after failures. */
export async function POST(request: Request) {
  const ip =
    request.headers.get("x-real-ip")?.trim() ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "local";
  const allowed = await allowIpRequest(request, {
    limit: 10,
    window: "5 m",
    windowMs: 5 * 60_000,
    prefix: "admin-login",
  });
  const state = failures.get(ip);
  if (!allowed || (state && state.until > Date.now())) {
    return NextResponse.json(
      { error: "尝试过于频繁，请稍后再试。" },
      { status: 429, headers: ADMIN_NO_STORE },
    );
  }
  if (!getAdminConfig().configured) {
    return NextResponse.json(
      { error: "后台未配置：请设置 ADMIN_PASSWORD 与 ADMIN_COOKIE_SECRET 后重启。" },
      { status: 503, headers: ADMIN_NO_STORE },
    );
  }
  const body = (await request.json().catch(() => null)) as { password?: unknown } | null;
  const password = typeof body?.password === "string" ? body.password : "";
  if (!verifyAdminPassword(password)) {
    const count = (state?.count || 0) + 1;
    failures.set(ip, { count, until: Date.now() + Math.min(60_000, 1000 * 2 ** Math.min(count, 6)) });
    return NextResponse.json({ error: "口令不正确。" }, { status: 401, headers: ADMIN_NO_STORE });
  }
  failures.delete(ip);
  return setAdminCookie(NextResponse.json({ ok: true }, { headers: ADMIN_NO_STORE }), request);
}

export async function DELETE(request: Request) {
  return clearAdminCookie(
    new NextResponse(null, { status: 204, headers: ADMIN_NO_STORE }),
    request,
  );
}