import { NextRequest, NextResponse } from "next/server";
import { getStory, removeStory, renameStory } from "@/lib/stories/story-store";
import { requireAuthenticatedUser } from "@/lib/supabase/server-auth";
import { NO_STORE_HEADERS, storyErrorResponse } from "@/lib/stories/story-route-helpers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

const ID_PATTERN = /^[0-9a-f-]{36}$/;

function notFound() {
  return NextResponse.json(
    { error: "没有找到这本绘本。" },
    { status: 404, headers: NO_STORE_HEADERS },
  );
}

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const user = await requireAuthenticatedUser(request);
    const { id } = await context.params;
    if (!ID_PATTERN.test(id)) return notFound();
    const story = getStory(user.id, id);
    return story
      ? NextResponse.json({ story }, { headers: NO_STORE_HEADERS })
      : notFound();
  } catch (error) {
    return storyErrorResponse(error);
  }
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  try {
    const user = await requireAuthenticatedUser(request);
    const { id } = await context.params;
    if (!ID_PATTERN.test(id)) return notFound();
    const body = (await request.json().catch(() => null)) as { title?: unknown } | null;
    if (typeof body?.title !== "string") {
      return NextResponse.json(
        { error: "缺少书名。" },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }
    const story = renameStory(user.id, id, body.title);
    return NextResponse.json({ story }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return storyErrorResponse(error);
  }
}

export async function DELETE(request: NextRequest, context: RouteContext) {
  try {
    const user = await requireAuthenticatedUser(request);
    const { id } = await context.params;
    if (!ID_PATTERN.test(id)) return notFound();
    return (await removeStory(user.id, id))
      ? new NextResponse(null, { status: 204, headers: NO_STORE_HEADERS })
      : notFound();
  } catch (error) {
    return storyErrorResponse(error);
  }
}