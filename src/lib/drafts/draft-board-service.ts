import "server-only";

import { z } from "zod";
import { getTextConnection } from "@/lib/admin/ai-settings";
import type { JsonConnection } from "@/lib/ai/json-chat";
import { QUOTA_EXHAUSTED_MESSAGE, reserveGenerationForUser } from "@/lib/auth/quota";
import { currentRevision } from "@/lib/drafts/draft-model";
import { getDraft, snapshotDraftRevision } from "@/lib/drafts/draft-store";
import { boardInstruction, generateBoard } from "@/lib/stories/board-ai";

export const draftBoardInput = z.object({
  instruction: boardInstruction,
  pages: z.array(z.object({
    kind: z.enum(["cover", "inner", "back"]),
    text: z.string().max(4000),
    description: z.string().max(4000),
  })).min(3),
});

export type DraftBoardInput = z.infer<typeof draftBoardInput>;

export class DraftBoardServiceError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "DraftBoardServiceError";
  }
}

export function validDraftBoardPages(pages: DraftBoardInput["pages"]) {
  const inner = pages.slice(1, -1);
  return pages[0]?.kind === "cover" && pages.at(-1)?.kind === "back" &&
    inner.every(page => page.kind === "inner") && inner.some(page => page.text.trim());
}

/** Synchronous board generation. No task row is created for this operation. */
export async function generateDraftBoard(input: DraftBoardInput & {
  userId: string;
  title: string;
  connection?: JsonConnection;
  signal?: AbortSignal;
}) {
  const { userId, title, pages, instruction, signal } = input;
  const connection = input.connection ?? getTextConnection();
  // Every storyboard rebuild costs one daily generation.
  const quota = reserveGenerationForUser(userId);
  if (!quota.success) {
    throw new DraftBoardServiceError(429, QUOTA_EXHAUSTED_MESSAGE(quota.limit));
  }
  try {
    return await generateBoard(connection, {
      title,
      pages,
      pageCount: pages.length - 2,
      instruction,
    }, signal);
  } catch (error) {
    await quota.release().catch(() => undefined);
    throw error;
  }
}

/** Builds source pages from the owned draft instead of trusting MCP input. */
export async function generateOwnedDraftBoard(
  userId: string,
  draftId: string,
  instruction: string,
  options: { signal?: AbortSignal } = {},
) {
  const draft = getDraft(userId, draftId);
  if (!draft) return null;
  const source = {
    instruction,
    pages: currentRevision(draft).pages.map(({ kind, text, description }) => ({ kind, text, description })),
  };
  const parsed = draftBoardInput.safeParse(source);
  if (!parsed.success || !validDraftBoardPages(parsed.data.pages)) {
    throw new DraftBoardServiceError(400, "请提供封面、含正文的内页和封底。");
  }
  const snapshot = snapshotDraftRevision(userId, draftId);
  const board = await generateDraftBoard({
    userId,
    title: draft.title,
    ...parsed.data,
    signal: options.signal,
  });
  return { draft: snapshot?.draft ?? draft, board };
}
