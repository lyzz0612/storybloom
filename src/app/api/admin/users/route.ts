import { NextResponse } from "next/server";
import { ADMIN_NO_STORE, adminErrorResponse, requireAdmin } from "@/lib/admin/admin-session";
import { countUserStories, createUser, listUsers, toPublicUser } from "@/lib/auth/users";
import { getDailyFreeGenerationLimit } from "@/lib/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    requireAdmin(request);
    const users = listUsers().map((row) => ({
      ...toPublicUser(row),
      storyCount: countUserStories(row.id),
    }));
    return NextResponse.json(
      { users, defaultDailyLimit: getDailyFreeGenerationLimit() },
      { headers: ADMIN_NO_STORE },
    );
  } catch (error) {
    return adminErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    requireAdmin(request);
    const body = (await request.json().catch(() => null)) as {
      username?: unknown;
      password?: unknown;
      displayName?: unknown;
      dailyLimit?: unknown;
    } | null;
    const row = await createUser({
      username: typeof body?.username === "string" ? body.username : "",
      password: typeof body?.password === "string" ? body.password : "",
      displayName: typeof body?.displayName === "string" ? body.displayName : null,
      dailyLimit:
        typeof body?.dailyLimit === "number"
          ? body.dailyLimit
          : body?.dailyLimit === null || body?.dailyLimit === undefined || body?.dailyLimit === ""
            ? null
            : Number.NaN,
    });
    return NextResponse.json({ user: toPublicUser(row) }, { status: 201, headers: ADMIN_NO_STORE });
  } catch (error) {
    return adminErrorResponse(error);
  }
}