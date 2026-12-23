import { z } from "zod";
import {
  draftIllustrationSchema,
  type DraftIllustrationInput,
} from "@/lib/draft-illustration-task";
import {
  currentRevision,
  pageCharacters,
  type DraftPage,
  type StoryDraft,
} from "@/lib/drafts/draft-model";
import {
  DraftStoreError,
  getDraft,
  updateDraft,
  type UpdateDraftInput,
} from "@/lib/drafts/draft-store";
import { McpCommandError, requireOwned } from "../types";

export const draftIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,80}$/);
export const pageIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
export const pageTextSchema = z.string().max(4000);
export const characterRoleSchema = z.enum([
  "child",
  "parent",
  "grandparent",
  "sibling",
  "pet",
  "other",
]);

export function ownedDraft(userId: string, draftId: string) {
  return requireOwned(getDraft(userId, draftId), "没有找到这份草稿，或你无权访问。");
}

export function ownedPage(draft: StoryDraft, pageId: string) {
  return requireOwned(
    currentRevision(draft).pages.find(page => page.id === pageId),
    "没有找到这一页，请刷新草稿后重试。",
  );
}

export function renumberPages(pages: DraftPage[]) {
  return pages.map((page, index) => page.page === index ? page : { ...page, page: index });
}

export function updateOwnedDraft(userId: string, draftId: string, patch: UpdateDraftInput) {
  try {
    return requireOwned(
      updateDraft(userId, draftId, patch),
      "没有找到这份草稿，或你无权访问。",
    );
  } catch (error) {
    if (error instanceof DraftStoreError) throw new McpCommandError(error.message);
    throw error;
  }
}

export function saveDraftPages(userId: string, draft: StoryDraft, pages: DraftPage[]) {
  return updateOwnedDraft(userId, draft.id, { pages: renumberPages(pages) });
}

/** Only the server-owned draft can supply prompt text, style and cast references. */
export function illustrationInputForPage(draft: StoryDraft, page: DraftPage): DraftIllustrationInput {
  return draftIllustrationSchema.parse({
    draftId: draft.id,
    pageKind: page.kind,
    page: page.page,
    innerPageCount: currentRevision(draft).pageCount,
    title: draft.title,
    text: page.text,
    description: page.description,
    style: draft.style,
    characters: pageCharacters(draft, page).map(({
      name,
      role,
      appearance,
      familyCharacterId,
      referenceImage,
    }) => ({ name, role, appearance, familyCharacterId, referenceImage })),
  });
}
