import { draftBody, draftRequest } from "@/lib/drafts/draft-route";
import { presentDraft } from "@/lib/drafts/draft-present";
import { applyDraftRevisionPatch, DraftStoreError } from "@/lib/drafts/draft-store";
import type { DraftRevisionPatch } from "@/lib/drafts/draft-store";

type Context = { params: Promise<{ id: string }> };

function invalid(message: string): never {
  throw new DraftStoreError(message);
}

function revisionNumber(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) invalid("版本号无效。");
  return value;
}

/**
 * History operations: snapshot / restore / rename+pin / delete. Unlike a
 * content save, these change the revision list, so the caller gets the whole
 * draft view back to replace what it shows.
 */
function toPatch(body: Record<string, unknown>): DraftRevisionPatch {
  const action = body.action;
  if (action === "snapshot") {
    if (body.label !== undefined && typeof body.label !== "string") invalid("版本名称无效。");
    if (body.pin !== undefined && typeof body.pin !== "boolean") invalid("钉住参数无效。");
    return {
      action,
      ...(body.label === undefined ? {} : { label: body.label }),
      ...(body.pin === undefined ? {} : { pin: body.pin }),
    };
  }
  if (action === "restore") return { action, revision: revisionNumber(body.revision) };
  if (action === "rename") {
    if (body.label !== undefined && body.label !== null && typeof body.label !== "string") invalid("版本名称无效。");
    if (body.pinned !== undefined && typeof body.pinned !== "boolean") invalid("钉住参数无效。");
    return {
      action,
      revision: revisionNumber(body.revision),
      ...(body.label === undefined ? {} : { label: body.label }),
      ...(body.pinned === undefined ? {} : { pinned: body.pinned }),
    };
  }
  if (action === "delete") return { action, revision: revisionNumber(body.revision) };
  return invalid("版本操作无效。");
}

export function POST(request: Request, { params }: Context) {
  return draftRequest(request, async (userId) => {
    const { id } = await params;
    const patch = toPatch(await draftBody(request) as Record<string, unknown>);
    const result = applyDraftRevisionPatch(userId, id, patch);
    return result && {
      draft: presentDraft(result.draft),
      revision: result.revision,
      created: result.created,
    };
  });
}
