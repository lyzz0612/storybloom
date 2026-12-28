import { draftBody, draftRequest } from "@/lib/drafts/draft-route";
import { deleteDraft, getDraft, updateDraft } from "@/lib/drafts/draft-store";
import { presentDraft } from "@/lib/drafts/draft-present";
type Context = { params: Promise<{ id: string }> };

export function GET(request: Request, { params }: Context) {
  return draftRequest(request, async (userId) => {
    const draft = getDraft(userId, (await params).id);
    return draft && { draft: presentDraft(draft) };
  });
}

/**
 * Content saves only. The response says whether the save succeeded: the
 * editable draft is already in the client, and echoing the whole history on
 * every keystroke is what made autosave expensive. History operations live in
 * `POST /api/drafts/[id]/revisions`.
 */
export function PATCH(request: Request, { params }: Context) {
  return draftRequest(request, async (userId) => {
    const draft = updateDraft(userId, (await params).id, await draftBody(request));
    return draft ? { ok: true } : null;
  });
}

export function DELETE(request: Request, { params }: Context) {
  return draftRequest(request, async (userId) => {
    deleteDraft(userId, (await params).id);
    return { ok: true };
  });
}
