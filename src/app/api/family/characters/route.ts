import { NextResponse } from "next/server";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import { FAMILY_NO_STORE, familyErrorResponse } from "@/lib/family/family-route-helpers";
import {
  deleteFamilyCharacter,
  familyPhotoUrls,
  getFamilyCharacter,
  listCharacterGroups,
  listFamilyCharacters,
  upsertFamilyCharacter,
  type FamilyCharacterInput,
} from "@/lib/family/family-store";
import { deleteFamilyVoice, listFamilyCharacterVoiceRows } from "@/lib/family/family-voice-store";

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
        groups: listCharacterGroups(user.id),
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

/**
 * Batch delete presets. Prefer `groupId` (or `groupId: null` for ungrouped) so
 * the server removes every row in the group, including legacy duplicates the
 * client-side list hides; `ids` remains available for explicit selections.
 */
export async function DELETE(request: Request) {
  try {
    const user = await requireAuthenticatedUser(request);
    const body = (await request.json().catch(() => null)) as
      | { ids?: unknown; groupId?: unknown }
      | null;
    let ids: string[];
    if (body && Object.prototype.hasOwnProperty.call(body, "groupId")) {
      const groupId = body.groupId;
      if (groupId !== null && typeof groupId !== "string") {
        return NextResponse.json({ error: "分组编号无效。" }, { status: 400, headers: NO_STORE });
      }
      if (groupId !== null && !listCharacterGroups(user.id).some(group => group.id === groupId)) {
        return NextResponse.json({ error: "没有找到这个分组。" }, { status: 404, headers: NO_STORE });
      }
      ids = listFamilyCharacters(user.id)
        .filter(character => groupId === null ? !character.group_id : character.group_id === groupId)
        .map(character => character.id);
    } else {
      ids = Array.isArray(body?.ids)
        ? [...new Set(body.ids.filter((id): id is string => typeof id === "string"))]
        : [];
      if (ids.length > 100) {
        return NextResponse.json({ error: "一次最多删除 100 个形象。" }, { status: 400, headers: NO_STORE });
      }
    }
    if (!ids.length) {
      return NextResponse.json({ error: "请选择要删除的形象。" }, { status: 400, headers: NO_STORE });
    }
    let deleted = 0;
    for (const id of ids) {
      if (!getFamilyCharacter(user.id, id)) continue;
      await deleteFamilyVoice(user.id, id);
      await deleteFamilyCharacter(user.id, id);
      deleted += 1;
    }
    return NextResponse.json({ deleted }, { headers: NO_STORE });
  } catch (error) {
    return familyErrorResponse(error);
  }
}