/**
 * A draft is the working copy that turns story text into pages: character
 * setup, cover, inner pages, and back page. Autosave edits the newest
 * revision in place; restoring an older revision appends a new one so history
 * is never rewritten in place.
 */
import { describeStoryboardPage } from "@/lib/storyboard-split";
import {
  mergeDraftCharacters,
  type DraftCharacter,
} from "@/lib/draft-characters";
import type { IllustrationStyle } from "@/types";
import {
  WORKSPACE_STORE_DRAFTS,
  createWorkspaceId,
  deleteWorkspaceRecord,
  readWorkspaceRecords,
  writeWorkspaceRecord,
} from "@/lib/workspace-db";

export type DraftPageKind = "cover" | "inner" | "back";
export type DraftImageStatus = "empty" | "pending" | "complete" | "failed";

export interface DraftPage {
  id: string;
  kind: DraftPageKind;
  /** Cover is 0, inner pages are 1..pageCount, the back page is pageCount + 1. */
  page: number;
  text: string;
  description: string;
  imageUrl?: string;
  imageStatus: DraftImageStatus;
}

export interface DraftRevision {
  revision: number;
  createdAt: string;
  /** Inner page count only; cover and back page are always additional. */
  pageCount: number;
  pages: DraftPage[];
}

export interface StoryDraft {
  id: string;
  title: string;
  /** Characters chosen for this draft only; the story text is never changed. */
  characters: DraftCharacter[];
  /** Illustration style shared by every page of this draft. */
  style: IllustrationStyle;
  revisions: DraftRevision[];
  createdAt: string;
  updatedAt: string;
}

export const ILLUSTRATION_STYLES: Array<{ value: IllustrationStyle; label: string }> = [
  { value: "watercolor", label: "水彩" },
  { value: "cartoon", label: "卡通" },
  { value: "fairytale", label: "童话" },
];

function normalizeStyle(value: unknown): IllustrationStyle {
  return value === "cartoon" || value === "fairytale" ? value : "watercolor";
}

export const DRAFT_REVISION_LIMIT = 20;
const DRAFT_TITLE_MAX_LENGTH = 40;
const FALLBACK_DRAFT_TITLE = "未命名绘本";

function toPageText(text: string) {
  return text.replace(/\r\n?/g, "\n").trim();
}

function normalizeDraftTitle(title: string, fallback: string) {
  const trimmed = title.trim() || fallback;
  return trimmed.length > DRAFT_TITLE_MAX_LENGTH
    ? `${trimmed.slice(0, DRAFT_TITLE_MAX_LENGTH)}…`
    : trimmed;
}

/** Cover page, inner pages, and back page in reading order. */
export function buildDraftPages({
  innerTexts,
  coverText = "",
  backText = "",
}: {
  innerTexts: string[];
  coverText?: string;
  backText?: string;
}): DraftPage[] {
  const inner = innerTexts.map(toPageText);
  const cover: DraftPage = {
    id: createWorkspaceId("page"),
    kind: "cover",
    page: 0,
    text: toPageText(coverText),
    description: "",
    imageStatus: "empty",
  };
  const innerPages = inner.map<DraftPage>((text, index) => ({
    id: createWorkspaceId("page"),
    kind: "inner",
    page: index + 1,
    text,
    description: describeStoryboardPage(text),
    imageStatus: "empty",
  }));
  const back: DraftPage = {
    id: createWorkspaceId("page"),
    kind: "back",
    page: inner.length + 1,
    text: toPageText(backText),
    description: "",
    imageStatus: "empty",
  };

  return [cover, ...innerPages, back];
}

export function countInnerPages(pages: DraftPage[]) {
  return pages.filter((page) => page.kind === "inner").length;
}

export function currentRevision(draft: StoryDraft): DraftRevision {
  return draft.revisions[draft.revisions.length - 1];
}

export function createDraftRecord({
  id = createWorkspaceId("draft"),
  title = "",
  innerTexts,
  coverText = "",
  backText = "",
  style = "watercolor",
  now = new Date().toISOString(),
}: {
  id?: string;
  title?: string;
  innerTexts: string[];
  coverText?: string;
  backText?: string;
  style?: IllustrationStyle;
  now?: string;
}): StoryDraft {
  const pages = buildDraftPages({ innerTexts, coverText, backText });
  return {
    id,
    title: normalizeDraftTitle(title, FALLBACK_DRAFT_TITLE),
    characters: [],
    style: normalizeStyle(style),
    revisions: [
      {
        revision: 1,
        createdAt: now,
        pageCount: countInnerPages(pages),
        pages,
      },
    ],
    createdAt: now,
    updatedAt: now,
  };
}

function trimRevisions(revisions: DraftRevision[]) {
  return revisions.slice(-DRAFT_REVISION_LIMIT);
}

/** Autosave: the newest revision changes in place, no new version appears. */
export function applyDraftPages(
  draft: StoryDraft,
  pages: DraftPage[],
  now = new Date().toISOString(),
): StoryDraft {
  const latest = currentRevision(draft);
  const nextRevision: DraftRevision = {
    ...latest,
    pageCount: countInnerPages(pages),
    pages,
  };

  return {
    ...draft,
    revisions: [...draft.revisions.slice(0, -1), nextRevision],
    updatedAt: now,
  };
}

/** Appends a snapshot of the current pages as a new revision. */
export function appendDraftRevision(
  draft: StoryDraft,
  pages?: DraftPage[],
  now = new Date().toISOString(),
): StoryDraft {
  const latest = currentRevision(draft);
  const snapshotPages = pages ?? latest.pages;
  const nextRevision: DraftRevision = {
    revision: latest.revision + 1,
    createdAt: now,
    pageCount: countInnerPages(snapshotPages),
    pages: snapshotPages,
  };

  return {
    ...draft,
    revisions: trimRevisions([...draft.revisions, nextRevision]),
    updatedAt: now,
  };
}

/**
 * "Back to this version" never mutates history: it copies the chosen revision
 * into a brand-new latest revision, so the old ones stay readable.
 */
export function restoreDraftRevision(
  draft: StoryDraft,
  revision: number,
  now = new Date().toISOString(),
): StoryDraft {
  const source = draft.revisions.find((item) => item.revision === revision);
  if (!source) return draft;
  return appendDraftRevision(draft, source.pages, now);
}

export function renameDraftRecord(
  draft: StoryDraft,
  title: string,
  now = new Date().toISOString(),
): StoryDraft {
  return {
    ...draft,
    title: normalizeDraftTitle(title, draft.title),
    updatedAt: now,
  };
}

/** Characters are draft-level state, so they never create a new revision. */
export function withAddedCharacters(
  draft: StoryDraft,
  incoming: DraftCharacter[],
  now = new Date().toISOString(),
): StoryDraft {
  const next = mergeDraftCharacters(draft.characters, incoming);
  if (next.length === draft.characters.length) return draft;
  return { ...draft, characters: next, updatedAt: now };
}

export function withRemovedCharacter(
  draft: StoryDraft,
  characterId: string,
  now = new Date().toISOString(),
): StoryDraft {
  const next = draft.characters.filter((character) => character.id !== characterId);
  if (next.length === draft.characters.length) return draft;
  return { ...draft, characters: next, updatedAt: now };
}

function normalizeDraft(record: StoryDraft): StoryDraft {
  return {
    ...record,
    characters: Array.isArray(record.characters) ? record.characters : [],
    style: normalizeStyle(record.style),
  };
}

export function sortDrafts(drafts: StoryDraft[]) {
  return [...drafts].sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
  );
}

export async function listDrafts() {
  const drafts = await readWorkspaceRecords<StoryDraft>(WORKSPACE_STORE_DRAFTS);
  return sortDrafts(drafts.map(normalizeDraft));
}

export async function getDraft(id: string) {
  const drafts = await readWorkspaceRecords<StoryDraft>(WORKSPACE_STORE_DRAFTS);
  const draft = drafts.find((item) => item.id === id);
  return draft ? normalizeDraft(draft) : null;
}

export async function createDraft(input: {
  title?: string;
  innerTexts: string[];
  coverText?: string;
  backText?: string;
}) {
  const draft = createDraftRecord(input);
  await writeWorkspaceRecord(WORKSPACE_STORE_DRAFTS, draft);
  return draft;
}

export async function saveDraftPages(id: string, pages: DraftPage[]) {
  const draft = await getDraft(id);
  if (!draft) return null;
  const next = applyDraftPages(draft, pages);
  await writeWorkspaceRecord(WORKSPACE_STORE_DRAFTS, next);
  return next;
}

export async function snapshotDraft(id: string, pages?: DraftPage[]) {
  const draft = await getDraft(id);
  if (!draft) return null;
  const next = appendDraftRevision(draft, pages);
  await writeWorkspaceRecord(WORKSPACE_STORE_DRAFTS, next);
  return next;
}

export async function restoreRevision(id: string, revision: number) {
  const draft = await getDraft(id);
  if (!draft) return null;
  const next = restoreDraftRevision(draft, revision);
  await writeWorkspaceRecord(WORKSPACE_STORE_DRAFTS, next);
  return next;
}

export async function renameDraft(id: string, title: string) {
  const draft = await getDraft(id);
  if (!draft) return null;
  const next = renameDraftRecord(draft, title);
  await writeWorkspaceRecord(WORKSPACE_STORE_DRAFTS, next);
  return next;
}

export async function deleteDraft(id: string) {
  await deleteWorkspaceRecord(WORKSPACE_STORE_DRAFTS, id);
}

export async function saveDraftCharacters(id: string, characters: DraftCharacter[]) {
  const draft = await getDraft(id);
  if (!draft) return null;
  const next: StoryDraft = { ...draft, characters, updatedAt: new Date().toISOString() };
  await writeWorkspaceRecord(WORKSPACE_STORE_DRAFTS, next);
  return next;
}

export async function saveDraftStyle(id: string, style: IllustrationStyle) {
  const draft = await getDraft(id);
  if (!draft) return null;
  const next: StoryDraft = {
    ...draft,
    style: normalizeStyle(style),
    updatedAt: new Date().toISOString(),
  };
  await writeWorkspaceRecord(WORKSPACE_STORE_DRAFTS, next);
  return next;
}
