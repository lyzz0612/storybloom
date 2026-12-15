import { draftBody, draftRequest } from "@/lib/drafts/draft-route";
import { createDraftFromBook } from "@/lib/drafts/draft-store";
import { recognizeDraftCharactersIfEmpty } from "@/lib/draft-cast";
import { presentDraft } from "@/lib/drafts/draft-present";

export function POST(request: Request) {
  return draftRequest(request, async (userId) => {
    const { bookId } = await draftBody(request);
    if (typeof bookId !== "string" || !bookId.trim()) throw new SyntaxError();
    const draft = await createDraftFromBook(userId, bookId);
    return draft && { draft: presentDraft(await recognizeDraftCharactersIfEmpty(userId, draft)) };
  });
}
