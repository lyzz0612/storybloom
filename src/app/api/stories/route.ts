import { NextRequest, NextResponse } from "next/server";
import { listStories, saveStory } from "@/lib/stories/story-store";
import { requireAuthenticatedUser } from "@/lib/supabase/server-auth";
import type { StoryHistoryStatus } from "@/lib/client-history";
import type { GenerateResponse } from "@/types";
import {
  NO_STORE_HEADERS,
  createTemporaryAssetReader,
  storyErrorResponse,
} from "@/lib/stories/story-route-helpers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_BODY_BYTES = 40 * 1024 * 1024;
const STATUSES = new Set<StoryHistoryStatus>(["generating", "complete", "failed"]);

export async function GET(request: NextRequest) {
  try {
    const user = await requireAuthenticatedUser(request);
    return NextResponse.json(
      { stories: listStories(user.id) },
      { headers: NO_STORE_HEADERS },
    );
  } catch (error) {
    return storyErrorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requireAuthenticatedUser(request);
    const declaredLength = Number(request.headers.get("content-length") || 0);
    if (declaredLength > MAX_BODY_BYTES) {
      return NextResponse.json(
        { error: "绘本数据过大，无法保存。" },
        { status: 413, headers: NO_STORE_HEADERS },
      );
    }
    const body = (await request.json().catch(() => null)) as {
      result?: GenerateResponse;
      status?: StoryHistoryStatus;
    } | null;
    if (!body?.result) {
      return NextResponse.json(
        { error: "缺少绘本数据。" },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }
    const story = await saveStory(
      user.id,
      {
        result: body.result,
        status: body.status && STATUSES.has(body.status) ? body.status : undefined,
      },
      createTemporaryAssetReader(request, user.id),
    );
    return NextResponse.json({ story }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return storyErrorResponse(error);
  }
}