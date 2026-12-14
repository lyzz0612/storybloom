import { draftBody, draftRequest } from "@/lib/drafts/draft-route";
import { createDraft, listDrafts, listDraftSummaries } from "@/lib/drafts/draft-store";

export function GET(request: Request) {
  const summary = new URL(request.url).searchParams.get("summary") === "1";
  return draftRequest(request, (userId) => ({ drafts: summary ? listDraftSummaries(userId) : listDrafts(userId) }));
}

export function POST(request: Request) {
  return draftRequest(request, async (userId) => {
    const draft = createDraft(userId, await draftBody(request));
    return draft && { draft };
  });
}
