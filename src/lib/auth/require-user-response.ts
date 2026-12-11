import "server-only";

import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth/session";

/**
 * For handlers that spend model/provider quota: returns a 401 response when no
 * user is signed in, or null when the request may continue.
 */
export async function rejectAnonymous(
  request: Request,
  message = "请先登录后再继续。",
) {
  const user = await getAuthenticatedUser(request);
  return user
    ? null
    : NextResponse.json(
        { error: message },
        { status: 401, headers: { "Cache-Control": "private, no-store, max-age=0" } },
      );
}