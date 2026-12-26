import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { z } from "zod";
import { cacheCharacterReference } from "@/lib/storage";
import { getTextConnection } from "@/lib/admin/ai-settings";
import { JsonChatError, requestJson } from "@/lib/ai/json-chat";
import { STORY_TEXT_MAX_LENGTH } from "@/lib/stories/story-text-model";
import { recognizeStoryCharacters } from "@/lib/story-character-recognition";
import { resolvePromptSystem } from "@/lib/ai/prompts";
import {
  readTextTask,
  startTextTask,
  TEXT_TASK_EXPIRED,
} from "@/lib/ai-tasks/text-task";

export const runtime = "nodejs";
export const maxDuration = 120;

const NO_STORE = { "Cache-Control": "private, no-store" };
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const ACCEPTED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const storyInput = z.object({
  storyText: z.string().trim().min(1).max(STORY_TEXT_MAX_LENGTH),
  pageTexts: z.array(z.string().max(4000)).max(100).optional(),
});

type RecognizedCast = Awaited<ReturnType<typeof recognizeStoryCharacters>>;

/**
 * A long story is recognised batch by batch, which is exactly the work a phone
 * drops when it locks. The POST only registers the run and returns its id.
 */
async function recognizeStory(request: Request, userId: string) {
  const input = storyInput.safeParse(await request.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: `故事正文应为 1 至 ${STORY_TEXT_MAX_LENGTH} 字。` }, { status: 400 });
  getTextConnection();
  const { storyText, pageTexts } = input.data;
  const taskId = startTextTask<{ characters: RecognizedCast }>("story_characters", userId, async () => {
    try {
      const characters = await recognizeStoryCharacters(storyText, { pageTexts });
      return { status: "complete", characters };
    } catch (error) {
      return {
        status: "failed",
        error: error instanceof JsonChatError ? error.message : "角色识别失败，请稍后重试。",
      };
    }
  });
  return NextResponse.json({ taskId, status: "pending" }, { headers: NO_STORE });
}

/** Polls a background recognition; the page owns nothing but the task id. */
export async function GET(request: Request) {
  const user = await getAuthenticatedUser(request);
  if (!user) return NextResponse.json({ error: "请先登录后再继续。" }, { status: 401, headers: NO_STORE });
  const taskId = new URL(request.url).searchParams.get("taskId");
  const state = readTextTask<{ characters: RecognizedCast }>("story_characters", user.id, taskId);
  if (!state) return NextResponse.json({ error: TEXT_TASK_EXPIRED }, { status: 410, headers: NO_STORE });
  return NextResponse.json(state, { headers: NO_STORE });
}

const recognitionSchema = z.object({
  valid: z.boolean(),
  subjectCount: z.number().int().min(0).max(20),
  summaryZh: z.string().max(180).optional().default(""),
  summaryEn: z.string().max(280).optional().default(""),
  prompt: z.string().max(600).optional().default(""),
  reasonZh: z.string().max(180).optional().default(""),
  reasonEn: z.string().max(280).optional().default(""),
});

function getErrorMessage(locale: "zh" | "en", zh: string, en: string) {
  return locale === "zh" ? zh : en;
}

export async function POST(request: Request) {
  const user = await getAuthenticatedUser(request);
  if (!user) {
    return NextResponse.json({ error: "请先登录后再继续。" }, { status: 401, headers: NO_STORE });
  }
  let locale: "zh" | "en" = "zh";
  try {
    if (request.headers.get("content-type")?.toLowerCase().includes("application/json")) return await recognizeStory(request, user.id);
    const formData = await request.formData();
    const image = formData.get("image");
    locale = formData.get("locale") === "en" ? "en" : "zh";

    if (!(image instanceof File)) {
      return NextResponse.json(
        { error: getErrorMessage(locale, "请选择一张人物照片。", "Choose a character photo.") },
        { status: 400 }
      );
    }
    if (!ACCEPTED_IMAGE_TYPES.has(image.type) || image.size <= 0 || image.size > MAX_IMAGE_BYTES) {
      return NextResponse.json(
        {
          error: getErrorMessage(
            locale,
            "图片格式不支持或文件过大，请上传 4MB 内的 JPG、PNG 或 WebP。",
            "Use a JPG, PNG, or WebP image under 4MB."
          ),
        },
        { status: 400 }
      );
    }

    const endpoint = getTextConnection();
    const bytes = Buffer.from(await image.arrayBuffer());
    const imageDataUri = `data:${image.type};base64,${bytes.toString("base64")}`;
    const model = process.env.CHARACTER_VISION_MODEL?.trim() || endpoint.model;
    const result = await requestJson({
      connection: model === endpoint.model ? endpoint : { baseUrl: endpoint.baseUrl, apiKey: endpoint.apiKey, model },
      name: "photo_character", signal: request.signal,
      schema: {
        type: "object", additionalProperties: false, required: Object.keys(recognitionSchema.shape),
        properties: { valid: { type: "boolean" }, subjectCount: { type: "integer" }, summaryZh: { type: "string" },
          summaryEn: { type: "string" }, prompt: { type: "string" }, reasonZh: { type: "string" }, reasonEn: { type: "string" } },
      },
      validate: value => recognitionSchema.parse(value),
      messages: [
        {
          role: "system",
          content: resolvePromptSystem("photo_character"),
        },
        {
          role: "user",
          content: [
            {
              type: "text",
              text: `Inspect this image and decide whether it contains exactly one clear main human subject suitable as a reusable storybook character reference. Ignore people shown only in posters, screens, or printed photos. Reject group photos, collages, no-person images, heavily obscured subjects, and images where the main person is too small to describe reliably.

Return exactly one JSON object with:
- valid: boolean. true only for one clear human subject.
- subjectCount: number of real visible human subjects.
- summaryZh: concise Chinese summary, at most 90 Chinese characters.
- summaryEn: concise English summary, at most 180 characters.
- prompt: English visual character description, at most 520 characters. Describe visible approximate age presentation, gender presentation when clear, face shape, hairstyle and hair color, visible eye cues, glasses and distinctive facial features. Future story scenes choose clothing separately. Omit the outfit, pose, photo background, ethnicity, nationality, identity, personality and attractiveness.
- reasonZh and reasonEn: short rejection reason when valid is false; otherwise empty strings.

Do not invent details that are not clearly visible.`,
            },
            { type: "image_url", image_url: { url: imageDataUri } },
          ],
        },
      ],
    });
    if (!result.valid || result.subjectCount !== 1 || !result.prompt.trim()) {
      return NextResponse.json(
        {
          error:
            (locale === "zh" ? result.reasonZh : result.reasonEn) ||
            getErrorMessage(
              locale,
              "请上传一张主体清晰、只包含一个人的照片。",
              "Upload a clear image with exactly one main person."
            ),
        },
        { status: 422 }
      );
    }

    const summary = (locale === "zh" ? result.summaryZh : result.summaryEn).trim();
    const referenceToken = await cacheCharacterReference({
      bytes,
      contentType: image.type,
    });
    return NextResponse.json({
      summary:
        summary ||
        getErrorMessage(locale, "已提取人物外观特征", "Visible character features extracted"),
      prompt: result.prompt.trim(),
      referenceToken,
    });
  } catch (error) {
    if (error instanceof JsonChatError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    const isTimeout = error instanceof Error && error.name === "AbortError";
    return NextResponse.json(
      {
        error: isTimeout
          ? getErrorMessage(
              locale,
              "人物识别超时，请换一张更清晰的照片后重试。",
              "Character recognition timed out. Try a clearer photo."
            )
          : getErrorMessage(
              locale,
              "人物识别失败，请稍后重试。",
              "Character recognition failed. Try again later."
            ),
      },
      { status: isTimeout ? 504 : 502 }
    );
  }
}
