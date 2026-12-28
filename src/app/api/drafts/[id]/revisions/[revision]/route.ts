import { draftRequest } from "@/lib/drafts/draft-route";
import { presentRevision } from "@/lib/drafts/draft-present";
import { getDraftRevision } from "@/lib/drafts/draft-store";

type Context = { params: Promise<{ id: string; revision: string }> };

/** One revision in full, for "open this version" without the rest of history. */
export function GET(request: Request, { params }: Context) {
  return draftRequest(request, async (userId) => {
    const { id, revision } = await params;
    const number = Number(revision);
    if (!Number.isInteger(number) || number < 1) return null;
    const found = getDraftRevision(userId, id, number);
    return found && { revision: presentRevision(found) };
  });
}
