import { NextResponse } from "next/server";
import sharp from "sharp";
import { z } from "zod";
import { AuthenticationError, requireAuthenticatedUser } from "@/lib/auth/session";
import { DRAFT_CHARACTER_ROLE_LABELS } from "@/lib/draft-characters";
import { countFamilyCharacters, newFamilyCharacterId, upsertFamilyCharacter } from "@/lib/family/family-store";
import { readMediaObject, writeMediaObject } from "@/lib/media/media-store";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store, max-age=0" };
const FAMILY_BUCKET = "family-photos";

const inputSchema = z.object({
  draftId: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/),
  characterId: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/),
  name: z.string().trim().min(1).max(40),
  role: z.enum(["child", "parent", "grandparent", "sibling", "pet", "other"]),
  appearance: z.string().max(300).default(""),
  referenceImage: z.object({
    bucket: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
    path: z.string().min(1).max(1024),
    source: z.enum(["library", "generated", "uploaded"]),
  }),
});

function errorResponse(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers: NO_STORE });
}

export async function POST(request: Request) {
  try {
    const user = await requireAuthenticatedUser(request);
    const parsed = inputSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return errorResponse("保存请求无效。", 400);
    const input = parsed.data;
    const reference = input.referenceImage;
    const ownedPrefix = reference.bucket === "character-references"
      ? `${user.id}/${input.draftId}/`
      : reference.bucket === FAMILY_BUCKET
        ? `${user.id}/`
        : null;
    if (!ownedPrefix || !reference.path.startsWith(ownedPrefix) || reference.path.includes("..")) {
      return errorResponse("参考形象路径无效。", 400);
    }
    const object = await readMediaObject(reference.bucket, reference.path);
    if (!object?.data.length) return errorResponse("参考形象不存在，请先生成参考图。", 404);

    const familyId = newFamilyCharacterId();
    const bytes = await sharp(object.data, { limitInputPixels: 30_000_000 })
      .rotate()
      .webp({ quality: 90 })
      .toBuffer();
    const path = `${user.id}/${familyId}/source.webp`;
    await writeMediaObject({ bucket: FAMILY_BUCKET, path, data: bytes, contentType: "image/webp" });
    const character = upsertFamilyCharacter(user.id, {
      id: familyId,
      display_name: input.name,
      relationship: DRAFT_CHARACTER_ROLE_LABELS[input.role],
      kind: input.role === "pet" ? "pet" : "person",
      description: input.appearance,
      source_photo_path: path,
      cartoonize: false,
      status: "ready",
      sort_order: countFamilyCharacters(user.id),
    });
    return NextResponse.json(
      {
        familyCharacterId: character.id,
        referenceImage: { bucket: FAMILY_BUCKET, path, source: "library" },
      },
      { headers: NO_STORE },
    );
  } catch (error) {
    if (error instanceof AuthenticationError) return errorResponse(error.message, 401);
    console.error("[draft-characters] save as family character failed", error);
    return errorResponse("保存为预设形象失败，请稍后重试。", 500);
  }
}
