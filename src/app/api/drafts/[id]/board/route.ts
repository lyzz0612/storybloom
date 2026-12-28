import { getDatabase } from "@/lib/db/sqlite";
import {
  boardConnection,
  boardFailure,
  boardJson,
  boardRequest,
  generateBoard,
} from "@/lib/stories/board-ai";
import {
  readTextTask,
  startTextTask,
  TEXT_TASK_EXPIRED,
} from "@/lib/ai-tasks/text-task";
import {
  draftBoardInput,
  validDraftBoardPages,
} from "@/lib/drafts/draft-board-service";
import { snapshotDraftRevision } from "@/lib/drafts/draft-store";
import {
  QUOTA_EXHAUSTED_MESSAGE,
  reserveGenerationForUser,
} from "@/lib/auth/quota";

export const maxDuration = 150;

type BoardResult = Awaited<ReturnType<typeof generateBoard>>;

const titleOf = (userId: string, id: string) =>
  getDatabase()
    .prepare("SELECT title FROM drafts WHERE user_id=? AND id=?")
    .get(userId, id) as { title: string } | undefined;

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return boardRequest(request, async userId => {
    const { id } = await params;
    const draft = titleOf(userId, id);
    if (!draft) return boardJson({ error: "找不到该草稿。" }, 404);
    const { pages, instruction } = draftBoardInput.parse(await request.json().catch(() => null));
    if (!validDraftBoardPages(pages)) {
      return boardJson({ error: "请提供封面、含正文的内页和封底。" }, 400);
    }
    snapshotDraftRevision(userId, id);
    const connection = boardConnection();
    // Every storyboard rebuild costs one daily generation.
    const quota = reserveGenerationForUser(userId);
    if (!quota.success) {
      return boardJson({ error: QUOTA_EXHAUSTED_MESSAGE(quota.limit) }, 429);
    }
    const { title } = draft;
    // REST keeps its preview semantics; only the MCP command merges the result.
    const taskId = startTextTask<BoardResult>("draft_board", userId, async () => {
      try {
        const board = await generateBoard(connection, {
          title,
          pages,
          pageCount: pages.length - 2,
          instruction,
        });
        return { status: "complete", ...board };
      } catch (error) {
        await quota.release().catch(() => undefined);
        return { status: "failed", error: boardFailure(error) };
      }
    });
    return boardJson({ taskId, status: "pending" });
  });
}

/** The page polls this instead of waiting on the POST connection. */
export function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return boardRequest(request, async userId => {
    const { id } = await params;
    if (!titleOf(userId, id)) return boardJson({ error: "找不到该草稿。" }, 404);
    const taskId = new URL(request.url).searchParams.get("taskId");
    const state = readTextTask<BoardResult>("draft_board", userId, taskId);
    if (!state) return boardJson({ error: TEXT_TASK_EXPIRED }, 410);
    return boardJson(state);
  });
}
