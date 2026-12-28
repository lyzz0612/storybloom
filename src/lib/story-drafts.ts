import { drafts } from "@/lib/client-content";
import type { DraftPage, StoryDraft } from "@/lib/drafts/draft-model";
export * from "@/lib/drafts/draft-model";

export const listDrafts = drafts.list;
export const getDraft = drafts.get;
export const createDraft = drafts.create;
export const deleteDraft = drafts.remove;
export const saveDraftPages = (id: string, pages: DraftPage[]) => drafts.update(id, { pages });
export const snapshotDraft = (id: string, label?: string) => drafts.history(id, { action: "snapshot", ...(label ? { label } : {}) });
export const restoreRevision = (id: string, revision: number) => drafts.history(id, { action: "restore", revision });
export const renameDraft = (id: string, title: string) => drafts.update(id, { title });
export const saveDraftCharacters = (id: string, characters: StoryDraft["characters"]) => drafts.update(id, { characters });
export const saveDraftStyle = (id: string, style: StoryDraft["style"]) => drafts.update(id, { style });
