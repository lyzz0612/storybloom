/**
 * A draft is the working copy that turns story text into pages: character
 * setup, cover, inner pages, and back page. Autosave edits the newest
 * revision in place; restoring an older revision appends a new one so history
 * is never rewritten in place.
 *
 * A revision records the layout settings and the page text of its moment, but
 * never the illustrations: pictures live only on the draft's current pages
 * (`draft_pages`), so an old version can never point at a file that has been
 * cleaned up.
 */
import {
  mergeDraftCharacters,
  reconcileDraftCharacters,
  type DraftCharacter,
} from "@/lib/draft-characters";
import type { IllustrationStyle } from "@/types";
import { createWorkspaceId } from "@/lib/content-id";
import {
  DEFAULT_BOOK_THEME_ID,
  normalizeBookIsbn,
  normalizeBookSummary,
  type BookLabel,
  type BookPageElementDefaults,
  type BookPageSnapshot,
  type BookPageStyleOverrides,
  type BookStyleTokens,
  type BookThemeId,
} from "@/lib/book-layout";
import { DEFAULT_STYLE_PRESET_ID } from "@/lib/illustration-style-spines";

export type DraftPageKind = "cover" | "inner" | "back";
export type DraftImageStatus = "empty" | "pending" | "complete" | "failed";

export type SceneDescriptions = {
  descriptions: string[];
  coverDescription: string;
  backDescription: string;
};

export type GeneratedBoard = SceneDescriptions & { pages: string[] };

export function validBoard(value: Partial<GeneratedBoard>, pageCount: number): value is GeneratedBoard {
  const valid = (text: unknown) => typeof text === "string" && !!text.trim() && text.length <= 4000;
  return Array.isArray(value.pages) && value.pages.length === pageCount && value.pages.every(valid)
    && Array.isArray(value.descriptions) && value.descriptions.length === pageCount && value.descriptions.every(valid)
    && valid(value.coverDescription) && valid(value.backDescription);
}

export interface DraftPage {
  id: string;
  kind: DraftPageKind;
  /** Cover is 0, inner pages are 1..pageCount, the back page is pageCount + 1. */
  page: number;
  text: string;
  description: string;
  /** Cast selected for this page. Undefined keeps the legacy whole-book behavior. */
  characterIds?: string[];
  imageUrl?: string;
  imageStatus: DraftImageStatus;
  /** Background task owning this page's current attempt; absent when idle. */
  imageJobId?: string;
  imageStartedAt?: string;
  /** User-facing reason the last attempt failed or needs a look. */
  imageError?: string;
}

/** Layout settings captured with every revision; restoring one rolls them back. */
export type DraftRevisionMeta = Pick<
  StoryDraft,
  "title" | "style" | "theme" | "summary" | "isbn" | "coverStyle" | "backStyle"
>;

export interface DraftRevision {
  revision: number;
  createdAt: string;
  /** Inner page count only; cover and back page are always additional. */
  pageCount: number;
  /** Optional user-given name; never inherited by a restored revision. */
  label?: string;
  /** Pinned revisions ignore the automatic window. */
  pinned: boolean;
  /** Content fingerprint used to merge identical snapshots. */
  contentHash?: string;
  /** Absent on revisions written before layout settings were versioned. */
  meta?: DraftRevisionMeta;
  pages: DraftPage[];
}

/** What the version list shows; the page bodies are fetched per revision. */
export interface DraftRevisionSummary {
  revision: number;
  createdAt: string;
  pageCount: number;
  label?: string;
  pinned: boolean;
  /** Short text of the cover and first inner pages, for picking a version. */
  preview: string;
  /** False for revisions written before layout settings were versioned. */
  hasMeta: boolean;
}

export interface StoryDraft {
  id: string;
  title: string;
  /** Page theme preset; independent from the illustration style. */
  theme: BookThemeId;
  /** Short story summary printed on the cover. */
  summary: string;
  /** Optional ISBN/barcode line printed on the back cover. */
  isbn: string;
  /**
   * Cover-page text/style overrides for this draft only. Unset fields fall back
   * to the admin label and layout preset.
   */
  coverStyle?: BookPageStyleOverrides;
  /** Back-cover text/style overrides, with the same fallback rule. */
  backStyle?: BookPageStyleOverrides;
  /** Characters chosen for this draft only; the story text is never changed. */
  characters: DraftCharacter[];
  /** Illustration style shared by every page of this draft. */
  style: IllustrationStyle;
  /** The live, editable pages; autosave rewrites these and never history. */
  pages: DraftPage[];
  /** Frozen version snapshots taken at version boundaries. */
  revisions: DraftRevision[];
  createdAt: string;
  updatedAt: string;
}

/**
 * API view of a draft: the live pages, the history as summaries, plus the
 * stored preset references and their resolved values.
 */
export interface StoryDraftView extends Omit<StoryDraft, "revisions"> {
  /** Number of the newest saved version; 0 when history is empty. */
  revision: number;
  /** Inner page count of the live pages. */
  pageCount: number;
  /** History entries without page bodies. */
  revisions: DraftRevisionSummary[];
  /** Inner-page tokens; cover and back cover resolve their own snapshots below. */
  layoutStyle: BookStyleTokens;
  label: BookLabel;
  /** Admin element defaults the draft falls back to, element by element. */
  pageElements: BookPageElementDefaults;
  /** Cover page style with the global values filled in for every unset field. */
  cover: BookPageSnapshot;
  /** Back-cover style with the global values filled in for every unset field. */
  back: BookPageSnapshot;
}

/** One revision opened on its own, with its page bodies. */
export type DraftRevisionDetail = DraftRevisionSummary & {
  meta?: DraftRevisionMeta;
  pages: DraftPage[];
};

/** Automatic revisions kept for every draft. */
export const DRAFT_AUTO_REVISION_LIMIT = 20;
/** Named revisions kept on top of the automatic window; they never consume it. */
export const DRAFT_PINNED_REVISION_LIMIT = 50;
export const DRAFT_REVISION_LABEL_MAX_LENGTH = 20;
export const DRAFT_REVISION_FALLBACK_LABEL = "未命名版本";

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
  descriptions,
  coverDescription = "",
  backDescription = "",
  coverText = "",
  backText = "",
}: Partial<SceneDescriptions> & {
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
    description: coverDescription,
    characterIds: [],
    imageStatus: "empty",
  };
  const innerPages = inner.map<DraftPage>((text, index) => ({
    id: createWorkspaceId("page"),
    kind: "inner",
    page: index + 1,
    text,
    description: descriptions?.[index] ?? "",
    characterIds: [],
    imageStatus: "empty",
  }));
  const back: DraftPage = {
    id: createWorkspaceId("page"),
    kind: "back",
    page: inner.length + 1,
    text: toPageText(backText),
    description: backDescription,
    characterIds: [],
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

export function pageCharacters(draft: Pick<StoryDraft, "characters">, page: DraftPage) {
  const characters = draft.characters;
  if (page.characterIds === undefined) return characters;
  const selected = new Set(page.characterIds);
  return characters.filter(character => selected.has(character.id));
}

/** Revisions only ever describe layout and text, never the pictures. */
export function stripPageImages(pages: DraftPage[]): DraftPage[] {
  return pages.map(({ imageUrl: _url, imageStatus: _status, imageJobId: _job, imageStartedAt: _started, imageError: _error, ...page }) => ({
    ...page,
    imageStatus: "empty" as const,
  }));
}

/**
 * Illustrations belong to the page, not to the version: a restored revision
 * keeps whatever picture the page shows now, matched by page id so a reorder
 * does not move pictures between pages.
 */
export function mergePageImages(pages: DraftPage[], current: DraftPage[]): DraftPage[] {
  const byId = new Map(current.map(page => [page.id, page]));
  return pages.map(page => {
    const live = byId.get(page.id);
    if (!live) return { ...page, imageUrl: undefined, imageStatus: "empty", imageJobId: undefined, imageStartedAt: undefined, imageError: undefined };
    return {
      ...page,
      ...(live.imageUrl ? { imageUrl: live.imageUrl } : {}),
      imageStatus: live.imageStatus,
      ...(live.imageJobId ? { imageJobId: live.imageJobId } : {}),
      ...(live.imageStartedAt ? { imageStartedAt: live.imageStartedAt } : {}),
      ...(live.imageError ? { imageError: live.imageError } : {}),
    };
  });
}

export function revisionMetaOf(draft: StoryDraft): DraftRevisionMeta {
  return {
    title: draft.title,
    style: draft.style,
    theme: draft.theme,
    summary: draft.summary,
    isbn: draft.isbn,
    ...(draft.coverStyle ? { coverStyle: draft.coverStyle } : {}),
    ...(draft.backStyle ? { backStyle: draft.backStyle } : {}),
  };
}

function revisionContent(meta: DraftRevisionMeta, pages: DraftPage[]) {
  return JSON.stringify({
    meta: {
      title: meta.title, style: meta.style, theme: meta.theme, summary: meta.summary,
      isbn: meta.isbn, coverStyle: meta.coverStyle ?? null, backStyle: meta.backStyle ?? null,
    },
    pageCount: countInnerPages(pages),
    pages: pages.map(page => ({
      id: page.id, kind: page.kind, page: page.page, text: page.text,
      description: page.description, characterIds: page.characterIds ?? null,
    })),
  });
}

/** FNV-1a (two 32-bit lanes) over the canonical content string; stable across runs. */
export function revisionContentHash(meta: DraftRevisionMeta, pages: DraftPage[]) {
  const text = revisionContent(meta, pages);
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 0x01000193) >>> 0;
    b = Math.imul(b ^ code, 0x85ebca6b) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}

export function normalizeRevisionLabel(label: string | null | undefined) {
  if (label === null || label === undefined) return undefined;
  const trimmed = label.trim().slice(0, DRAFT_REVISION_LABEL_MAX_LENGTH);
  return trimmed || undefined;
}

export function revisionPreview(pages: DraftPage[]) {
  const text = [pages[0], ...pages.slice(1, 4)]
    .map(page => page?.text?.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join(" · ");
  return text.length > 60 ? `${text.slice(0, 60)}…` : text;
}

export function summarizeRevision(revision: DraftRevision): DraftRevisionSummary {
  return {
    revision: revision.revision,
    createdAt: revision.createdAt,
    pageCount: revision.pageCount,
    ...(revision.label ? { label: revision.label } : {}),
    pinned: revision.pinned,
    preview: revisionPreview(revision.pages),
    hasMeta: revision.meta !== undefined,
  };
}

/**
 * Two independent windows: recent automatic revisions and every pinned one.
 * Pinned revisions never consume the automatic budget, so the rule is two
 * slices rather than an eviction loop.
 */
export function trimRevisions(revisions: DraftRevision[]) {
  const auto = revisions.filter(revision => !revision.pinned).slice(-DRAFT_AUTO_REVISION_LIMIT);
  const keep = new Set(auto);
  for (const revision of revisions) if (revision.pinned) keep.add(revision);
  return revisions.filter(revision => keep.has(revision));
}

export function createDraftRecord({
  id = createWorkspaceId("draft"),
  title = "",
  innerTexts,
  descriptions,
  coverDescription,
  backDescription,
  coverText = "",
  backText = "",
  style = DEFAULT_STYLE_PRESET_ID,
  theme = DEFAULT_BOOK_THEME_ID,
  summary = "",
  isbn = "",
  now = new Date().toISOString(),
}: Partial<SceneDescriptions> & {
  id?: string;
  title?: string;
  innerTexts: string[];
  coverText?: string;
  backText?: string;
  style?: IllustrationStyle;
  theme?: BookThemeId;
  summary?: string;
  isbn?: string;
  now?: string;
}): StoryDraft {
  const pages = buildDraftPages({ innerTexts, coverText, backText, descriptions, coverDescription, backDescription });
  const draft: StoryDraft = {
    id,
    title: normalizeDraftTitle(title, FALLBACK_DRAFT_TITLE),
    theme: typeof theme === "string" && theme.trim() ? theme : DEFAULT_BOOK_THEME_ID,
    summary: normalizeBookSummary(summary),
    isbn: normalizeBookIsbn(isbn),
    characters: [],
    style: typeof style === "string" && style.trim() ? style : DEFAULT_STYLE_PRESET_ID,
    pages,
    revisions: [],
    createdAt: now,
    updatedAt: now,
  };
  const meta = revisionMetaOf(draft);
  return {
    ...draft,
    revisions: [{
      revision: 1,
      createdAt: now,
      pageCount: countInnerPages(pages),
      pinned: false,
      contentHash: revisionContentHash(meta, pages),
      meta,
      pages: stripPageImages(pages),
    }],
  };
}

/** The newest saved version; the live pages may be ahead of it. */
export function revisionNumber(draft: StoryDraft) {
  return draft.revisions.length ? currentRevision(draft).revision : 0;
}

/** Autosave: the live pages change, the saved versions do not. */
export function applyDraftPages(
  draft: StoryDraft,
  pages: DraftPage[],
  now = new Date().toISOString(),
): StoryDraft {
  return { ...draft, pages, updatedAt: now };
}

/**
 * Appends a snapshot of the live pages as a new version. Identical content
 * reuses the newest version instead of adding one, so switching pages without
 * editing anything never creates an empty version.
 */
export function appendDraftRevision(
  draft: StoryDraft,
  pages?: DraftPage[],
  now = new Date().toISOString(),
  options: { label?: string; pinned?: boolean } = {},
): StoryDraft {
  const latest = currentRevision(draft);
  const snapshotPages = stripPageImages(pages ?? draft.pages);
  const meta = revisionMetaOf(draft);
  const contentHash = revisionContentHash(meta, snapshotPages);
  const latestHash = latest.contentHash ?? revisionContentHash(
    latest.meta ?? meta,
    latest.pages,
  );
  const label = normalizeRevisionLabel(options.label);

  if (contentHash === latestHash) {
    const merged: DraftRevision = {
      ...latest,
      ...(label ? { label } : {}),
      pinned: latest.pinned || Boolean(options.pinned),
    };
    return {
      ...draft,
      revisions: [...draft.revisions.slice(0, -1), merged],
      updatedAt: now,
    };
  }

  const nextRevision: DraftRevision = {
    revision: latest.revision + 1,
    createdAt: now,
    pageCount: countInnerPages(snapshotPages),
    pinned: Boolean(options.pinned),
    contentHash,
    meta,
    pages: snapshotPages,
    ...(label ? { label } : {}),
  };

  return {
    ...draft,
    revisions: trimRevisions([...draft.revisions, nextRevision]),
    updatedAt: now,
  };
}

/**
 * "Back to this version" never mutates history: it applies the chosen version
 * to the live pages and appends a copy as the newest version. Layout settings
 * come from the snapshot; illustrations stay as they are now.
 */
export function restoreDraftRevision(
  draft: StoryDraft,
  revision: number,
  now = new Date().toISOString(),
): StoryDraft {
  const source = draft.revisions.find((item) => item.revision === revision);
  if (!source) return draft;
  const latest = currentRevision(draft);
  const restored: StoryDraft = {
    ...draft,
    ...(source.meta ?? {}),
    pages: mergePageImages(source.pages, draft.pages),
  };
  const pages = stripPageImages(restored.pages);
  const meta = revisionMetaOf(restored);
  const nextRevision: DraftRevision = {
    revision: latest.revision + 1,
    createdAt: now,
    pageCount: countInnerPages(pages),
    pinned: false,
    contentHash: revisionContentHash(meta, pages),
    meta,
    pages,
  };
  return {
    ...restored,
    revisions: trimRevisions([...draft.revisions, nextRevision]),
    updatedAt: now,
  };
}

/** Renames or pins one revision; history content is never touched. */
export function updateDraftRevision(
  draft: StoryDraft,
  revision: number,
  patch: { label?: string | null; pinned?: boolean },
  now = new Date().toISOString(),
): StoryDraft {
  const index = draft.revisions.findIndex(item => item.revision === revision);
  if (index < 0) return draft;
  const target = draft.revisions[index];
  const label = patch.label === undefined ? target.label : normalizeRevisionLabel(patch.label);
  const next: DraftRevision = {
    ...target,
    ...(label ? { label } : { label: undefined }),
    pinned: patch.pinned === undefined ? target.pinned : patch.pinned,
  };
  const revisions = [...draft.revisions];
  revisions[index] = next;
  return { ...draft, revisions: trimRevisions(revisions), updatedAt: now };
}

/** Drops one revision; the editable (newest) revision is never removable. */
export function deleteDraftRevision(
  draft: StoryDraft,
  revision: number,
  now = new Date().toISOString(),
): StoryDraft {
  if (revision === currentRevision(draft).revision) return draft;
  const revisions = draft.revisions.filter(item => item.revision !== revision);
  if (revisions.length === draft.revisions.length) return draft;
  return { ...draft, revisions, updatedAt: now };
}

export function countPinnedRevisions(draft: StoryDraft) {
  return draft.revisions.filter(revision => revision.pinned).length;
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

export type RecognizedDraftCharacter = Pick<DraftCharacter, "name" | "role" | "appearance"> & {
  /** One-based inner-page numbers where this character appears. */
  pages: number[];
};

/**
 * Merges a recognition result into the cast and the page assignments. Shared
 * by the server draft model and the client workspace, which holds pages
 * without the revision list.
 */
export function reconcileRecognizedCast(
  characters: DraftCharacter[],
  pages: DraftPage[],
  recognized: RecognizedDraftCharacter[],
) {
  const incoming = recognized.map(character => ({
    id: createWorkspaceId("char"),
    name: character.name,
    recognizedName: character.name,
    role: character.role,
    appearance: character.appearance?.trim() || undefined,
    source: "story" as const,
  }));
  const merged = reconcileDraftCharacters(characters, incoming);
  const byRecognizedName = new Map(merged.map(character => [character.recognizedName, character]));
  const charactersById = new Map(merged.map(character => [character.id, character]));
  const nextPages = pages.map(page => {
    const selected = (page.characterIds ?? []).filter(id => charactersById.has(id));
    if (page.kind !== "inner") {
      return page.characterIds === undefined ? page : { ...page, characterIds: selected };
    }
    const manual = selected.filter(id => charactersById.get(id)?.source !== "story");
    const automatic = recognized.flatMap(character => {
      if (!character.pages.includes(page.page)) return [];
      const match = byRecognizedName.get(character.name);
      return match ? [match.id] : [];
    });
    return { ...page, characterIds: [...new Set([...manual, ...automatic])] };
  });
  return { characters: merged, pages: nextPages };
}

/** Reconciles the cast and records the automatic inner-page associations. */
export function withRecognizedCharacters(
  draft: StoryDraft,
  recognized: RecognizedDraftCharacter[],
  now = new Date().toISOString(),
): StoryDraft {
  const next = reconcileRecognizedCast(draft.characters, draft.pages, recognized);
  return applyDraftPages({ ...draft, characters: next.characters, updatedAt: now }, next.pages, now);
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

export function sortDrafts(drafts: StoryDraft[]) {
  return [...drafts].sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
}
