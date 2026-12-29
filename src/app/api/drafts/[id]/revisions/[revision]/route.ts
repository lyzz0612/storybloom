import { draftRequest } from "@/lib/drafts/draft-route";
import { getDraft } from "@/lib/drafts/draft-store";

type Context = { params: Promise<{ id: string; revision: string }> };

export function GET(request: Request, { params }: Context) {
  return draftRequest(request, async userId => {
    const { id, revision: rawRevision } = await params;
    const revisionNumber = Number(rawRevision);
    if (!Number.isInteger(revisionNumber) || revisionNumber < 1) throw new SyntaxError();
    const draft = getDraft(userId, id);
    if (!draft) return null;
    const revision = draft.revisions.find(item => item.revision === revisionNumber);
    return revision && { draftId: id, revision };
  });
}
