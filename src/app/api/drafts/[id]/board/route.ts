import { z } from "zod";
import { getDatabase } from "@/lib/db/sqlite";
import { BOOK_INNER_PAGE_MAX } from "@/lib/books/book-model";
import { boardConnection, boardInstruction, boardJson, boardRequest, generateBoard } from "@/lib/stories/board-ai";
import {
  QUOTA_EXHAUSTED_MESSAGE,
  quotaScopes,
  reserveGenerationForUser,
} from "@/lib/auth/quota";

export const maxDuration = 150;

const input = z.object({
  instruction: boardInstruction,
  pages: z.array(z.object({
    kind: z.enum(["cover", "inner", "back"]), text: z.string().max(4000), description: z.string().max(4000),
  })).min(3).max(BOOK_INNER_PAGE_MAX + 2),
});

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return boardRequest(request, async userId => {
    const { id } = await params;
    const draft = getDatabase().prepare("SELECT title FROM drafts WHERE user_id=? AND id=?").get(userId, id) as { title: string } | undefined;
    if (!draft) return boardJson({ error: "找不到该草稿。" }, 404);
    const { pages, instruction } = input.parse(await request.json().catch(() => null));
    const inner = pages.slice(1, -1);
    if (pages[0].kind !== "cover" || pages.at(-1)?.kind !== "back" || inner.some(p => p.kind !== "inner") || !inner.some(p => p.text.trim())) {
      return boardJson({ error: "请提供封面、含正文的内页和封底。" }, 400);
    }
    const connection = await boardConnection(request, userId);
    if (connection instanceof Response) return connection;
    // Board regeneration shares one charge per draft/day with page descriptions.
    const quota = reserveGenerationForUser(userId, {
      scope: quotaScopes.draftEditing(id),
    });
    if (!quota.success) {
      return boardJson({ error: QUOTA_EXHAUSTED_MESSAGE(quota.limit) }, 429);
    }
    // This is a preview. Only the draft editor may merge it with existing page IDs and images.
    try {
      const board = await generateBoard(connection, { title: draft.title, pages, pageCount: inner.length, instruction }, request.signal);
      return boardJson(board);
    } catch (error) {
      await quota.release().catch(() => undefined);
      throw error;
    }
  });
}
