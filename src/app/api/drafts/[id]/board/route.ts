import { getDatabase } from "@/lib/db/sqlite";
import { boardConnection, boardJson, boardRequest } from "@/lib/stories/board-ai";
import {
  DraftBoardServiceError,
  draftBoardInput,
  generateDraftBoard,
  validDraftBoardPages,
} from "@/lib/drafts/draft-board-service";

export const maxDuration = 150;

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return boardRequest(request, async userId => {
    const { id } = await params;
    const draft = getDatabase().prepare("SELECT title FROM drafts WHERE user_id=? AND id=?").get(userId, id) as { title: string } | undefined;
    if (!draft) return boardJson({ error: "找不到该草稿。" }, 404);
    const { pages, instruction } = draftBoardInput.parse(await request.json().catch(() => null));
    if (!validDraftBoardPages(pages)) {
      return boardJson({ error: "请提供封面、含正文的内页和封底。" }, 400);
    }
    const connection = await boardConnection(request, userId);
    if (connection instanceof Response) return connection;
    try {
      // REST keeps its preview semantics; only the MCP command merges the result.
      const board = await generateDraftBoard({
        userId,
        title: draft.title,
        pages,
        instruction,
        connection,
        signal: request.signal,
      });
      return boardJson(board);
    } catch (error) {
      if (error instanceof DraftBoardServiceError) {
        return boardJson({ error: error.message }, error.status);
      }
      throw error;
    }
  });
}
