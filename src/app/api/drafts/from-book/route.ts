import { draftBody, draftRequest } from "@/lib/drafts/draft-route";
import { createDraftFromBook } from "@/lib/drafts/draft-store";
import { recognizeDraftCharactersIfEmpty } from "@/lib/draft-cast";

export function POST(request: Request) {
  return draftRequest(request, async (userId) => {
    const { bookId } = await draftBody(request);
    if (typeof bookId !== "string" || !bookId.trim()) throw new SyntaxError();
    const draft = await createDraftFromBook(userId, bookId);
    return draft && { draft: await recognizeDraftCharactersIfEmpty(userId, draft) };
  });
}
