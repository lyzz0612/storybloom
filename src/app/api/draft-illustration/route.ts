import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { allowIpRequest } from "@/lib/request-rate-limit";
import {
  DraftIllustrationServiceError,
  enqueueDraftIllustration,
  getDraftIllustrationTask,
} from "@/lib/drafts/draft-illustration-service";

export const runtime = "nodejs";
export const maxDuration = 300;

const NO_STORE = { "Cache-Control": "private, no-store, max-age=0" };

function errorResponse(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers: NO_STORE });
}

export async function POST(request: Request) {
  const user = await getAuthenticatedUser(request);
  if (!user) {
    return errorResponse("请先登录后再生成插画。", 401);
  }

  try {
    const result = await enqueueDraftIllustration(
      user,
      await request.json().catch(() => null),
      {
        // Keep IP throttling at the REST boundary. The shared service invokes
        // this only for new work, after active-task de-duplication.
        beforeReserve: async input => {
          if (!(await allowIpRequest(request, {
            limit: 40,
            window: "1 h",
            windowMs: 60 * 60 * 1000,
            prefix: "draft-illustration",
            identifier: input.draftId,
          }))) {
            throw new DraftIllustrationServiceError(429, "生成太频繁了，请稍后再试。");
          }
        },
      },
    );
    return NextResponse.json(result, { status: 202, headers: NO_STORE });
  } catch (error) {
    if (error instanceof DraftIllustrationServiceError) {
      return errorResponse(error.message, error.status);
    }
    throw error;
  }
}

export async function GET(request: Request) {
  const user = await getAuthenticatedUser(request);
  if (!user) {
    return errorResponse("请先登录后再查看生成结果。", 401);
  }
  try {
    const result = getDraftIllustrationTask(user.id, new URL(request.url).searchParams.get("taskId"));
    return NextResponse.json(result, {
      status: result.status === "pending" ? 202 : 200,
      headers: NO_STORE,
    });
  } catch (error) {
    if (error instanceof DraftIllustrationServiceError) {
      return errorResponse(error.message, error.status);
    }
    throw error;
  }
}
