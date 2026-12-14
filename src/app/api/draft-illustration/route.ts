import { NextResponse } from "next/server";
import sharp from "sharp";
import { getDatabase } from "@/lib/db/sqlite";
import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { allowIpRequest } from "@/lib/request-rate-limit";
import { generateIllustration } from "@/lib/image-generator";
import { listFamilyCharacters } from "@/lib/family/family-store";
import { normalizeFamilyCharacterAppearance } from "@/lib/family-character-identity";
import { buildDraftIllustrationPrompt } from "@/lib/draft-illustration-prompt";
import type { FamilyCharacterInput } from "@/types";

export const runtime = "nodejs";
export const maxDuration = 300;

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const NO_STORE = { "Cache-Control": "private, no-store, max-age=0" };

const draftIllustrationSchema = z.object({
  draftId: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/),
  pageKind: z.enum(["cover", "inner", "back"]),
  page: z.number().int().min(0).max(17),
  innerPageCount: z.number().int().min(1).max(16),
  title: z.string().max(60).default(""),
  text: z.string().max(4000).default(""),
  description: z.string().max(4000).optional(),
  style: z.enum(["watercolor", "cartoon", "fairytale"]),
  characters: z
    .array(
      z.object({
        name: z.string().min(1).max(40),
        role: z.enum(["child", "parent", "grandparent", "sibling", "pet", "other"]),
        appearance: z.string().max(300).optional(),
        familyCharacterId: z.string().uuid().optional(),
      }),
    )
    .max(6)
    .default([]),
});

function errorResponse(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers: NO_STORE });
}

/** Family rows carry the reference photos the image provider needs. */
function selectFamilyReferences(userId: string, ids: string[]) {
  if (!ids.length) return { familyCharacters: [] as FamilyCharacterInput[], castIds: [] as string[] };

  const rowsById = new Map(
    listFamilyCharacters(userId)
      .filter((row) => ids.includes(row.id))
      .map((row) => [row.id, row]),
  );
  const castIds = ids.filter((id) => rowsById.has(id));

  const familyCharacters = castIds.map((id) => {
    const row = rowsById.get(id)!;
    const referenceAssetPath = row.cartoonize
      ? row.canonical_photo_path || row.source_photo_path
      : row.source_photo_path || row.canonical_photo_path;
    return {
      id: row.id,
      name: row.display_name,
      relation: row.relationship,
      appearance: normalizeFamilyCharacterAppearance({
        name: row.display_name,
        relation: row.relationship,
        appearance: row.description?.trim() || `${row.relationship} ${row.display_name}`,
      }),
      referenceAssetPath: referenceAssetPath || undefined,
      sourceReferenceAssetPath: row.source_photo_path || undefined,
      canonicalReferenceAssetPath:
        row.cartoonize && row.canonical_photo_path ? row.canonical_photo_path : undefined,
      isProtagonist: false,
    } satisfies FamilyCharacterInput;
  });

  return { familyCharacters, castIds };
}

/** Normalize provider output before saving an independently editable page. */
async function toDataUri(imageUrl: string) {
  if (imageUrl.startsWith("data:image/svg+xml;charset=UTF-8,")) {
    const svg = decodeURIComponent(imageUrl.slice(imageUrl.indexOf(",") + 1));
    const bytes = await sharp(Buffer.from(svg), { limitInputPixels: 16_000_000 }).webp().toBuffer();
    return `data:image/webp;base64,${bytes.toString("base64")}`;
  }
  if (imageUrl.startsWith("data:")) return imageUrl;

  const response = await fetch(imageUrl, { signal: AbortSignal.timeout(45_000) });
  if (!response.ok) {
    throw new Error(`image-fetch-failed:${response.status}`);
  }
  const contentType = response.headers.get("content-type") || "image/png";
  if (!contentType.startsWith("image/")) {
    throw new Error("image-fetch-not-an-image");
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.byteLength > MAX_IMAGE_BYTES) {
    throw new Error("image-too-large");
  }
  return `data:${contentType};base64,${buffer.toString("base64")}`;
}

export async function POST(request: Request) {
  const user = await getAuthenticatedUser(request);
  if (!user) {
    return errorResponse("请先登录后再生成插画。", 401);
  }

  const body = await request.json().catch(() => null);
  const parsed = draftIllustrationSchema.safeParse(body);
  if (!parsed.success) {
    return errorResponse("插画请求缺少必要信息。", 400);
  }
  const input = parsed.data;
  if (!getDatabase().prepare("SELECT 1 FROM drafts WHERE user_id=? AND id=?").get(user.id, input.draftId)) {
    return errorResponse("没有找到这份草稿。", 404);
  }

  if (
    !(await allowIpRequest(request, {
      limit: 40,
      window: "1 h",
      windowMs: 60 * 60 * 1000,
      prefix: "draft-illustration",
      identifier: input.draftId,
    }))
  ) {
    return errorResponse("生成太频繁了，请稍后再试。", 429);
  }

  const familyIds = input.characters
    .map((character) => character.familyCharacterId)
    .filter((id): id is string => Boolean(id));
  const { familyCharacters, castIds } = selectFamilyReferences(user.id, familyIds);

  const prompt = buildDraftIllustrationPrompt({
    pageKind: input.pageKind,
    page: input.page,
    innerPageCount: input.innerPageCount,
    title: input.title,
    text: input.text,
    description: input.description,
    style: input.style,
    characters: input.characters,
  });

  try {
    const generated = await generateIllustration(prompt, Math.floor(Math.random() * 999999), {
      storyId: input.draftId,
      pageNumber: input.page + 1,
      style: input.style,
      familyCharacters,
      castIds,
    });

    return NextResponse.json(
      {
        imageUrl: await toDataUri(generated.imageUrl),
        provider: generated.provider,
        page: input.page,
      },
      { headers: NO_STORE },
    );
  } catch {
    return errorResponse("这一页的插画没有生成成功，请稍后再试。", 502);
  }
}
