import { deleteStoryText, getStoryText, saveStoryText } from "@/lib/stories/story-text-store";
import { storyResponse } from "../response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export function GET(request: Request, context: RouteContext) {
  return storyResponse(request, async (userId) => {
    const story = getStoryText(userId, (await context.params).id);
    return story ? { story } : null;
  });
}

export function PATCH(request: Request, context: RouteContext) {
  return storyResponse(request, async (userId) => {
    const body = await request.json().catch(() => null);
    const story = saveStoryText(userId, (await context.params).id, body);
    return story ? { story } : null;
  });
}

export function DELETE(request: Request, context: RouteContext) {
  return storyResponse(request, async (userId) => {
    return deleteStoryText(userId, (await context.params).id) ? { ok: true } : null;
  });
}
