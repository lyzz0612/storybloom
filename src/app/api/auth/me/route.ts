import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { getRemainingGenerations } from "@/lib/auth/quota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const user = await getAuthenticatedUser(request);
  return NextResponse.json(
    user
      ? { user, quota: getRemainingGenerations(user) }
      : { user: null, quota: null },
    { headers: { "Cache-Control": "private, no-store, max-age=0" } },
  );
}