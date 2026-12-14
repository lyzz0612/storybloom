import { draftBody, draftRequest } from "@/lib/drafts/draft-route";
import { deleteDraft, getDraft, updateDraft } from "@/lib/drafts/draft-store";

type Context = { params: Promise<{ id: string }> };

export function GET(request: Request, { params }: Context) {
  return draftRequest(request, async (userId) => {
    const draft = getDraft(userId, (await params).id);
    return draft && { draft };
  });
}

export function PATCH(request: Request, { params }: Context) {
  return draftRequest(request, async (userId) => {
    const draft = updateDraft(userId, (await params).id, await draftBody(request));
    return draft && { draft };
  });
}

export function DELETE(request: Request, { params }: Context) {
  return draftRequest(request, async (userId) => {
    deleteDraft(userId, (await params).id);
    return { ok: true };
  });
}
