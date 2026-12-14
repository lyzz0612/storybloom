import { createStoryText, listStoryTexts } from "@/lib/stories/story-text-store";
import { storyResponse } from "./response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return storyResponse(request, async (userId) => ({ stories: listStoryTexts(userId) }));
}

export function POST(request: Request) {
  return storyResponse(request, async (userId) => {
    const body = await request.json().catch(() => null);
    return { story: createStoryText(userId, body) };
  });
}
