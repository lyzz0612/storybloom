import { draftBody, draftRequest } from "@/lib/drafts/draft-route";
import {
  deleteDraftRevision,
  restoreDraftRevision,
  snapshotDraftRevision,
  updateDraftRevision,
} from "@/lib/drafts/draft-store";
import { presentDraft } from "@/lib/drafts/draft-present";

type Context = { params: Promise<{ id: string }> };

export function POST(request: Request, { params }: Context) {
  return draftRequest(request, async userId => {
    const { id } = await params;
    const body = await draftBody(request);
    switch (body.action) {
      case "snapshot": {
        const result = snapshotDraftRevision(userId, id, { label: body.label, pin: body.pin });
        return result && {
          draft: presentDraft(result.draft),
          revision: result.revision,
          created: result.created,
          ...(result.duplicateOf !== undefined ? { duplicateOf: result.duplicateOf } : {}),
        };
      }
      case "restore": {
        const draft = restoreDraftRevision(userId, id, body.revision);
        return draft && { draft: presentDraft(draft) };
      }
      case "update": {
        const draft = updateDraftRevision(userId, id, body.revision, {
          label: body.label,
          pinned: body.pinned,
        });
        return draft && { draft: presentDraft(draft) };
      }
      case "delete": {
        const draft = deleteDraftRevision(userId, id, body.revision);
        return draft && { draft: presentDraft(draft) };
      }
      default:
        throw new SyntaxError();
    }
  });
}
