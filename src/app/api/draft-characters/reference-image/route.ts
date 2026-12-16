import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import sharp from "sharp";
import { AuthenticationError, requireAuthenticatedUser } from "@/lib/auth/session";
import {
  CHARACTER_REFERENCE_BUCKET,
  type DraftCharacter,
  type DraftCharacterReference,
} from "@/lib/draft-characters";
import { getDraft, updateDraft } from "@/lib/drafts/draft-store";
import { removeMediaObjects, writeMediaObject } from "@/lib/media/media-store";

export const runtime = "nodejs";

/**
 * User-uploaded appearance reference for one draft character. Files live in the
 * existing `character-references` bucket under `<userId>/<draftId>/`, next to
 * the generated references, so illustration assembly already picks them up.
 */
const NO_STORE = { "Cache-Control": "private, no-store, max-age=0" };
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const UPLOADABLE_TYPES = new Set(["image/webp", "image/jpeg", "image/png"]);
const ID_PATTERN = /^[A-Za-z0-9_-]{1,80}$/;

function errorResponse(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers: NO_STORE });
}

function readTarget(request: Request) {
  const params = new URL(request.url).searchParams;
  const draftId = params.get("draftId") || "";
  const characterId = params.get("characterId") || "";
  return ID_PATTERN.test(draftId) && ID_PATTERN.test(characterId)
    ? { draftId, characterId }
    : null;
}

function replaceReference(
  characters: DraftCharacter[],
  characterId: string,
  referenceImage?: DraftCharacterReference,
) {
  return characters.map((character) =>
    character.id === characterId
      ? { ...character, referenceImage, familyCharacterId: undefined }
      : character,
  );
}

/** Drops the file a replaced/cleared reference pointed at, never another draft's. */
async function removeRetiredReference(
  userId: string,
  draftId: string,
  reference: DraftCharacterReference | undefined,
  keepPath?: string,
) {
  if (
    !reference ||
    reference.bucket !== CHARACTER_REFERENCE_BUCKET ||
    reference.path === keepPath ||
    !reference.path.startsWith(`${userId}/${draftId}/`)
  ) {
    return;
  }
  await removeMediaObjects(CHARACTER_REFERENCE_BUCKET, [reference.path]).catch((error) => {
    console.error("[draft-characters] stale reference cleanup failed", error);
  });
}

export async function POST(request: Request) {
  try {
    const user = await requireAuthenticatedUser(request);
    const target = readTarget(request);
    if (!target) return errorResponse("角色参数无效。", 400);
    const draft = getDraft(user.id, target.draftId);
    if (!draft) return errorResponse("没有找到这份草稿。", 404);
    const character = draft.characters.find((item) => item.id === target.characterId);
    if (!character) return errorResponse("没有找到这个角色。", 404);

    const contentType = (request.headers.get("content-type") || "")
      .split(";")[0]
      .trim()
      .toLowerCase();
    if (!UPLOADABLE_TYPES.has(contentType)) {
      return errorResponse("请上传 JPG、PNG 或 WebP 图片。", 415);
    }
    const declaredSize = Number(request.headers.get("content-length") || 0);
    if (declaredSize > MAX_IMAGE_BYTES) {
      return errorResponse("形象图片需在 8MB 以内。", 413);
    }
    const bytes = Buffer.from(await request.arrayBuffer());
    if (!bytes.length) return errorResponse("请选择一张图片。", 400);
    if (bytes.length > MAX_IMAGE_BYTES) {
      return errorResponse("形象图片需在 8MB 以内。", 413);
    }

    let webp: Buffer;
    try {
      webp = await sharp(bytes, { limitInputPixels: 30_000_000 })
        .rotate()
        .resize({ width: 1024, height: 1200, fit: "inside", withoutEnlargement: true })
        .webp({ quality: 90 })
        .toBuffer();
    } catch {
      return errorResponse("无法识别这张图片，请换一张 JPG、PNG 或 WebP 图片。", 400);
    }

    // Content-addressed so replacing an image changes the URL: the media route
    // serves these files immutably, and a stable path would keep the old bytes
    // in every browser cache.
    const digest = createHash("sha256").update(webp).digest("hex").slice(0, 12);
    const path = `${user.id}/${target.draftId}/${target.characterId}-${digest}.webp`;
    await writeMediaObject({
      bucket: CHARACTER_REFERENCE_BUCKET,
      path,
      data: webp,
      contentType: "image/webp",
    });

    const referenceImage: DraftCharacterReference = {
      bucket: CHARACTER_REFERENCE_BUCKET,
      path,
      source: "uploaded",
    };
    const updated = updateDraft(user.id, target.draftId, {
      characters: replaceReference(draft.characters, target.characterId, referenceImage),
    });
    if (!updated) {
      await removeMediaObjects(CHARACTER_REFERENCE_BUCKET, [path]).catch(() => {});
      return errorResponse("草稿已变更，请刷新后重试。", 409);
    }
    await removeRetiredReference(user.id, target.draftId, character.referenceImage, path);

    return NextResponse.json(
      { referenceImage, characters: updated.characters },
      { headers: NO_STORE },
    );
  } catch (error) {
    if (error instanceof AuthenticationError) return errorResponse(error.message, 401);
    console.error("[draft-characters] reference upload failed", error);
    return errorResponse("形象图片上传失败，请稍后重试。", 500);
  }
}

export async function DELETE(request: Request) {
  try {
    const user = await requireAuthenticatedUser(request);
    const target = readTarget(request);
    if (!target) return errorResponse("角色参数无效。", 400);
    const draft = getDraft(user.id, target.draftId);
    if (!draft) return errorResponse("没有找到这份草稿。", 404);
    if (!draft.characters.some((item) => item.id === target.characterId)) {
      return errorResponse("没有找到这个角色。", 404);
    }

    const previous = draft.characters.find((item) => item.id === target.characterId)?.referenceImage;
    const updated = updateDraft(user.id, target.draftId, {
      characters: replaceReference(draft.characters, target.characterId),
    });
    if (!updated) return errorResponse("草稿已变更，请刷新后重试。", 409);
    await removeRetiredReference(user.id, target.draftId, previous);
    return NextResponse.json({ characters: updated.characters }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof AuthenticationError) return errorResponse(error.message, 401);
    console.error("[draft-characters] reference removal failed", error);
    return errorResponse("形象图片移除失败，请稍后重试。", 500);
  }
}
