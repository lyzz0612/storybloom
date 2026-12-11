import { NextResponse } from "next/server";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import { FAMILY_NO_STORE, familyErrorResponse } from "@/lib/family/family-route-helpers";
import { FamilyStoreError, getFamilyCharacter } from "@/lib/family/family-store";
import { getFamilyCharacterVoiceRow } from "@/lib/family/family-voice-store";
import {
  FAMILY_VOICE_MAX_SAMPLE_BYTES,
  FAMILY_VOICE_SAMPLE_BUCKET,
  areFamilyVoiceTypeAndExtensionCompatible,
  normalizeFamilyVoiceContentType,
  parseOwnedFamilyVoiceSamplePath,
} from "@/lib/family-voice";
import { removeMediaObjects, writeMediaObject } from "@/lib/media/media-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

function ownedSamplePath(userId: string, characterId: string, request: Request) {
  const file = new URL(request.url).searchParams.get("file") || "";
  const path = `${userId}/${characterId}/${file}`;
  const parsed = parseOwnedFamilyVoiceSamplePath(path, userId, characterId);
  if (!parsed) throw new FamilyStoreError(400, "录音文件名无效。");
  return { path, parsed };
}

/** Upload one recording; raw audio body, `?file=<uuid>.wav|mp3`. */
export async function POST(request: Request, context: RouteContext) {
  try {
    const user = await requireAuthenticatedUser(request);
    const { id } = await context.params;
    const character = getFamilyCharacter(user.id, id);
    if (!character) throw new FamilyStoreError(404, "没有找到这个家庭角色。");
    if (character.kind !== "person") throw new FamilyStoreError(400, "只有家庭人物角色可以录制声音。");
    const { path, parsed } = ownedSamplePath(user.id, id, request);
    const contentType = normalizeFamilyVoiceContentType(
      (request.headers.get("content-type") || "").split(";")[0].trim(),
    );
    if (!contentType || !areFamilyVoiceTypeAndExtensionCompatible(contentType, parsed.extension)) {
      throw new FamilyStoreError(415, "录音格式无效，请使用 WAV 或 MP3。");
    }
    const bytes = Buffer.from(await request.arrayBuffer());
    if (bytes.length === 0 || bytes.length > FAMILY_VOICE_MAX_SAMPLE_BYTES) {
      throw new FamilyStoreError(413, "录音文件需在 10MB 以内。");
    }
    await writeMediaObject({ bucket: FAMILY_VOICE_SAMPLE_BUCKET, path, data: bytes, contentType });
    return NextResponse.json({ path }, { headers: FAMILY_NO_STORE });
  } catch (error) {
    return familyErrorResponse(error);
  }
}

/** Remove an uploaded recording that was never bound (the bound one is kept). */
export async function DELETE(request: Request, context: RouteContext) {
  try {
    const user = await requireAuthenticatedUser(request);
    const { id } = await context.params;
    const { path } = ownedSamplePath(user.id, id, request);
    if (getFamilyCharacterVoiceRow(user.id, id)?.sample_audio_path === path) {
      return new NextResponse(null, { status: 204, headers: FAMILY_NO_STORE });
    }
    await removeMediaObjects(FAMILY_VOICE_SAMPLE_BUCKET, [path]);
    return new NextResponse(null, { status: 204, headers: FAMILY_NO_STORE });
  } catch (error) {
    return familyErrorResponse(error);
  }
}