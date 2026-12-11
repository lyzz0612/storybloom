import "server-only";

import { NextResponse } from "next/server";
import { AuthenticationError } from "@/lib/auth/session";
import { FamilyStoreError } from "@/lib/family/family-store";

export const FAMILY_NO_STORE = { "Cache-Control": "private, no-store, max-age=0" };

export function familyErrorResponse(error: unknown) {
  if (error instanceof AuthenticationError) {
    return NextResponse.json({ error: "请先登录。" }, { status: 401, headers: FAMILY_NO_STORE });
  }
  if (error instanceof FamilyStoreError) {
    return NextResponse.json({ error: error.message }, { status: error.status, headers: FAMILY_NO_STORE });
  }
  console.error("[family] request failed", error);
  return NextResponse.json(
    { error: "家庭资料暂时无法处理，请稍后再试。" },
    { status: 500, headers: FAMILY_NO_STORE },
  );
}