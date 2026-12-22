import { NextResponse } from "next/server";
import { z } from "zod";
import {
  claimCanonicalGeneration,
  finishCanonicalGeneration,
  getFamilyCharacter,
} from "@/lib/family/family-store";
import {
  AuthenticationError,
  requireAuthenticatedUser,
} from "@/lib/auth/session";
import { generateReferenceImage } from "@/lib/image-generator";
import {
  MAX_FAMILY_CHARACTER_GENERATIONS,
  getRemainingFamilyCharacterGenerations,
  normalizeFamilyCharacterGenerationCount,
} from "@/lib/family-character-generation";
import { DEFAULT_FAMILY_IMAGE_CROP } from "@/lib/family-image-crop";
import { getFamilyCharacterAgeGuidance, normalizeFamilyCharacterAppearance } from "@/lib/family-character-identity";
import { readMediaObject, writeMediaObject } from "@/lib/media/media-store";
import { resolvePromptSystem } from "@/lib/ai/prompts";

export const runtime = "nodejs";
export const maxDuration = 300;

const idSchema = z.string().uuid();
const FAMILY_BUCKET = "family-photos";


async function generateCanonicalCharacter(input: {
  imageDataUri: string;
  displayName: string;
  relationship: string;
  kind: "person" | "pet";
  description: string;
}) {
  const relationship = input.relationship.trim();
  const subject =
    input.kind === "pet"
      ? `${input.displayName}, an animal storybook character`
      : relationship
        ? `${input.displayName}, the child's ${relationship}`
        : `${input.displayName}, a storybook character`;
  const prompt = resolvePromptSystem("family_character", {
    subject,
    characterNotes: input.description ? `Additional character notes: ${normalizeFamilyCharacterAppearance({
      name: input.displayName, relation: input.relationship, appearance: input.description,
    })}.` : "",
    ageGuidance: getFamilyCharacterAgeGuidance({ name: input.displayName, relation: input.relationship }) ?? "",
  });

  const imageDataUri = await generateReferenceImage({
    prompt,
    referenceImages: [input.imageDataUri],
    auditCategory: "family_character",
  });
  const match = imageDataUri.match(/^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i);
  if (!match) {
    throw new Error("图片提供商没有返回可保存的图片。");
  }
  return { bytes: Buffer.from(match[2], "base64"), contentType: match[1] };
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  let characterId = "";
  let userId = "";
  let generationClaimed = false;
  let claimedGenerationCount = 0;
  try {
    const user = await requireAuthenticatedUser(request);
    userId = user.id;
    characterId = idSchema.parse((await context.params).id);
    const character = getFamilyCharacter(user.id, characterId);

    if (!character) {
      return NextResponse.json({ error: "没有找到这个预设形象。" }, { status: 404 });
    }
    if (!character.source_photo_path) {
      return NextResponse.json({ error: "请先上传一张参考照片。" }, { status: 400 });
    }
    if (!character.cartoonize) {
      return NextResponse.json(
        { error: "这个角色当前选择保留真实照片，请先开启卡通化。" },
        { status: 400 },
      );
    }
    if (!character.source_photo_path.startsWith(`${user.id}/${character.id}/`)) {
      return NextResponse.json({ error: "参考照片路径无效。" }, { status: 400 });
    }
    if (character.status === "processing") {
      return NextResponse.json(
        { error: "这个角色正在生成卡通形象，请稍候。" },
        { status: 409 },
      );
    }

    const currentGenerationCount = normalizeFamilyCharacterGenerationCount(
      character.canonical_generation_count,
    );
    if (currentGenerationCount >= MAX_FAMILY_CHARACTER_GENERATIONS) {
      return NextResponse.json(
        { error: "这个预设形象已经用完 5 次卡通形象生成机会。" },
        { status: 429 },
      );
    }

    const claimed = claimCanonicalGeneration(
      user.id,
      character.id,
      currentGenerationCount,
      MAX_FAMILY_CHARACTER_GENERATIONS,
    );
    if (claimed === null) {
      return NextResponse.json(
        { error: "生成状态已经变化，请刷新后再试。" },
        { status: 409 },
      );
    }
    generationClaimed = true;
    claimedGenerationCount = normalizeFamilyCharacterGenerationCount(claimed);

    const sourceBlob = await readMediaObject(FAMILY_BUCKET, character.source_photo_path);
    if (!sourceBlob) {
      throw new Error("参考照片下载失败。");
    }

    const sourceType = sourceBlob.contentType || "image/webp";
    const generated = await generateCanonicalCharacter({
      imageDataUri: `data:${sourceType};base64,${sourceBlob.data.toString("base64")}`,
      displayName: character.display_name,
      relationship: character.relationship,
      kind: character.kind,
      description: character.description,
    });

    const canonicalPath = `${user.id}/${character.id}/canonical.png`;
    await writeMediaObject({
      bucket: FAMILY_BUCKET,
      path: canonicalPath,
      data: generated.bytes,
      contentType: generated.contentType,
    });
    finishCanonicalGeneration(user.id, character.id, {
      ok: true,
      canonicalPath,
      crop: DEFAULT_FAMILY_IMAGE_CROP,
    });

    return NextResponse.json({
      ok: true,
      status: "ready",
      generationCount: claimedGenerationCount,
      remainingGenerations: getRemainingFamilyCharacterGenerations(
        claimedGenerationCount,
      ),
    });
  } catch (error) {
    if (error instanceof AuthenticationError) {
      return NextResponse.json({ error: "请先登录。" }, { status: 401 });
    }

    const message = error instanceof Error ? error.message : "角色形象生成失败。";
    if (generationClaimed && characterId && userId) {
      try {
        // A failed attempt does not count against the 5-generation allowance.
        finishCanonicalGeneration(userId, characterId, {
          ok: false,
          message,
          generationCount: Math.max(0, claimedGenerationCount - 1),
        });
      } catch {
        // Preserve the original generation error if status persistence also fails.
      }
    }
    console.error("[family-character-generate]", error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
