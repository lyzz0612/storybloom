import { NextResponse } from "next/server";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import { FAMILY_NO_STORE, familyErrorResponse } from "@/lib/family/family-route-helpers";
import { deleteCharacterGroup, renameCharacterGroup } from "@/lib/family/family-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, context: RouteContext) {
  try {
    const user = await requireAuthenticatedUser(request);
    const { id } = await context.params;
    const body = (await request.json().catch(() => null)) as { name?: unknown } | null;
    return NextResponse.json(
      { group: renameCharacterGroup(user.id, id, body?.name) },
      { headers: FAMILY_NO_STORE },
    );
  } catch (error) {
    return familyErrorResponse(error);
  }
}

/** Deletes the group only; its presets become ungrouped. */
export async function DELETE(request: Request, context: RouteContext) {
  try {
    const user = await requireAuthenticatedUser(request);
    const { id } = await context.params;
    const ok = deleteCharacterGroup(user.id, id);
    if (!ok) {
      return NextResponse.json({ error: "没有找到这个分组。" }, { status: 404, headers: FAMILY_NO_STORE });
    }
    return NextResponse.json({ ok }, { headers: FAMILY_NO_STORE });
  } catch (error) {
    return familyErrorResponse(error);
  }
}
