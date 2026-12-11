import { NextResponse } from "next/server";
import {
  SESSION_COOKIE,
  getSessionToken,
  sessionCookieOptions,
  signOut,
} from "@/lib/auth/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  signOut(getSessionToken(request));
  const response = new NextResponse(null, {
    status: 204,
    headers: { "Cache-Control": "private, no-store, max-age=0" },
  });
  response.cookies.set(SESSION_COOKIE, "", sessionCookieOptions(request, 0));
  return response;
}