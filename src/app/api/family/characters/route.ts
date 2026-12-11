import { NextResponse } from "next/server";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import { FAMILY_NO_STORE, familyErrorResponse } from "@/lib/family/family-route-helpers";
import {
  familyPhotoUrls,
  listFamilyCharacters,
  upsertFamilyCharacter,
  type FamilyCharacterInput,
} from "@/lib/family/family-store";
import { listFamilyCharacterVoiceRows } from "@/lib/family/family-voice-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = FAMILY_NO_STORE;

/** Characters, their voice bindings and photo URLs for the signed-in user. */
export async function GET(request: Request) {
  try {
    const user = await requireAuthenticatedUser(request);
    const characters = listFamilyCharacters(user.id);
    return NextResponse.json(
      {
        profileId: user.id,
        characters,
        voices: listFamilyCharacterVoiceRows(user.id),
        urls: familyPhotoUrls(characters),
      },
      { headers: NO_STORE },
    );
  } catch (error) {
    return familyErrorResponse(error);
  }
}

export async function PUT(request: Request) {
  try {
    const user = await requireAuthenticatedUser(request);
    const body = (await request.json().catch(() => null)) as FamilyCharacterInput | null;
    if (!body) {
      return NextResponse.json({ error: "缺少角色数据。" }, { status: 400, headers: NO_STORE });
    }
    return NextResponse.json(
      { character: upsertFamilyCharacter(user.id, body) },
      { headers: NO_STORE },
    );
  } catch (error) {
    return familyErrorResponse(error);
  }
}