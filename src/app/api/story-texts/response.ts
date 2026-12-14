import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { AuthenticationError, requireAuthenticatedUser } from "@/lib/auth/session";
import { STORY_TEXT_MAX_LENGTH, STORY_TEXT_TITLE_MAX_LENGTH } from "@/lib/stories/story-text-model";

const headers = { "Cache-Control": "private, no-store, max-age=0" };

function failure(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers });
}

export async function storyResponse(
  request: Request,
  handle: (userId: string) => Promise<object | null>,
) {
  try {
    const user = await requireAuthenticatedUser(request);
    const result = await handle(user.id);
    return result ? NextResponse.json(result, { headers }) : failure("没有找到这个故事。", 404);
  } catch (error) {
    if (error instanceof AuthenticationError) return failure(error.message, 401);
    if (error instanceof ZodError) {
      return failure(`故事信息无效，标题最多 ${STORY_TEXT_TITLE_MAX_LENGTH} 字，正文需为 1 至 ${STORY_TEXT_MAX_LENGTH} 字。`, 400);
    }
    console.error("[story-texts] request failed", error);
    return failure("故事暂时无法保存或读取，请稍后再试。", 500);
  }
}
