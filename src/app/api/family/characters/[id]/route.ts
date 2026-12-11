import { NextResponse } from "next/server";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import { FAMILY_NO_STORE, familyErrorResponse } from "@/lib/family/family-route-helpers";
import {
  FamilyStoreError,
  deleteFamilyCharacter,
  getFamilyCharacter,
  patchFamilyCharacter,
  saveFamilyPhoto,
} from "@/lib/family/family-store";
import { deleteFamilyVoice } from "@/lib/family/family-voice-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

/** Crop updates. */
export async function PATCH(request: Request, context: RouteContext) {
  try {
    const user = await requireAuthenticatedUser(request);
    const { id } = await context.params;
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    return NextResponse.json(
      { character: patchFamilyCharacter(user.id, id, body || {}) },
      { headers: FAMILY_NO_STORE },
    );
  } catch (error) {
    return familyErrorResponse(error);
  }
}

/** Upload the reference photo: raw image body, `?name=source`. */
export async function POST(request: Request, context: RouteContext) {
  try {
    const user = await requireAuthenticatedUser(request);
    const { id } = await context.params;
    const name = new URL(request.url).searchParams.get("name");
    if (name !== "source") throw new FamilyStoreError(400, "只能上传参考照片。");
    const contentType = (request.headers.get("content-type") || "").split(";")[0].trim();
    const bytes = Buffer.from(await request.arrayBuffer());
    const path = await saveFamilyPhoto({
      userId: user.id,
      characterId: id,
      name: "source",
      bytes,
      contentType,
    });
    return NextResponse.json({ path }, { headers: FAMILY_NO_STORE });
  } catch (error) {
    return familyErrorResponse(error);
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  try {
    const user = await requireAuthenticatedUser(request);
    const { id } = await context.params;
    if (!getFamilyCharacter(user.id, id)) {
      return NextResponse.json({ error: "没有找到这个家庭角色。" }, { status: 404, headers: FAMILY_NO_STORE });
    }
    await deleteFamilyVoice(user.id, id);
    await deleteFamilyCharacter(user.id, id);
    return new NextResponse(null, { status: 204, headers: FAMILY_NO_STORE });
  } catch (error) {
    return familyErrorResponse(error);
  }
}