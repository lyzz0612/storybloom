import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import sharp from "sharp";
import { z } from "zod";
import { AuthenticationError, requireAuthenticatedUser } from "@/lib/auth/session";
import { bookImageSize } from "@/lib/book-layout";
import { buildCharacterReferencePrompt } from "@/lib/character-reference-prompt";
import { getDraft } from "@/lib/drafts/draft-store";
import { generateIllustration } from "@/lib/image-generator";
import { writeMediaObject } from "@/lib/media/media-store";
import { allowIpRequest } from "@/lib/request-rate-limit";

export const runtime = "nodejs";
export const maxDuration = 300;

const NO_STORE = { "Cache-Control": "private, no-store, max-age=0" };
const CHARACTER_REFERENCE_BUCKET = "character-references";

const inputSchema = z.object({
  draftId: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/),
  characterId: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/),
  name: z.string().trim().min(1).max(40),
  role: z.enum(["child", "parent", "grandparent", "sibling", "pet", "other"]),
  appearance: z.string().max(300).default(""),
  style: z.string().trim().min(1).max(128),
});

function errorResponse(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers: NO_STORE });
}

async function readImageBytes(imageUrl: string) {
  if (imageUrl.startsWith("data:")) {
    const comma = imageUrl.indexOf(",");
    const header = imageUrl.slice(5, comma);
    const payload = imageUrl.slice(comma + 1);
    return header.includes(";base64")
      ? Buffer.from(payload, "base64")
      : Buffer.from(decodeURIComponent(payload), "utf8");
  }
  const response = await fetch(imageUrl, { signal: AbortSignal.timeout(45_000) });
  if (!response.ok) throw new Error(`image-fetch-failed:${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

export async function POST(request: Request) {
  try {
    const user = await requireAuthenticatedUser(request);
    const parsed = inputSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return errorResponse("参考形象请求无效。", 400);
    const input = parsed.data;
    if (!getDraft(user.id, input.draftId)) return errorResponse("没有找到这份草稿。", 404);
    if (
      !(await allowIpRequest(request, {
        limit: 30,
        window: "1 h",
        windowMs: 60 * 60 * 1000,
        prefix: "character-reference",
      }))
    ) {
      return errorResponse("生成太频繁了，请稍后再试。", 429);
    }

    const prompt = buildCharacterReferencePrompt({
      name: input.name,
      role: input.role,
      appearance: input.appearance,
      style: input.style,
    });
    const generated = await generateIllustration(prompt, Math.floor(Math.random() * 999999), {
      storyId: input.draftId,
      style: input.style,
      imageSize: bookImageSize("inner"),
      auditCategory: "character_reference",
    });
    const source = await readImageBytes(generated.imageUrl);
    const bytes = await sharp(source, { limitInputPixels: 30_000_000 })
      .rotate()
      .resize({ width: 1024, height: 1200, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 90 })
      .toBuffer();
    const path = `${user.id}/${input.draftId}/${input.characterId}.webp`;
    const version = createHash("sha256").update(bytes).digest("hex").slice(0, 12);
    await writeMediaObject({
      bucket: CHARACTER_REFERENCE_BUCKET,
      path,
      data: bytes,
      contentType: "image/webp",
    });
    return NextResponse.json(
      { referenceImage: { bucket: CHARACTER_REFERENCE_BUCKET, path, source: "generated", version } },
      { headers: NO_STORE },
    );
  } catch (error) {
    if (error instanceof AuthenticationError) return errorResponse(error.message, 401);
    console.error("[draft-characters] reference generation failed", error);
    return errorResponse("参考形象生成失败，请稍后重试。", 500);
  }
}
