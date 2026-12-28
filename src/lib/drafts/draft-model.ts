/**
 * A draft keeps editable pages separately from immutable revisions. Autosave
 * only changes the editable pages; operation boundaries append a text/style
 * snapshot. Illustrations always belong to the editable pages, never history.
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

export type DraftRevisionPage = Omit<DraftPage,
  "imageUrl" | "imageStatus" | "imageJobId" | "imageStartedAt" | "imageError">;

export type RevisionMeta = Pick<StoryDraft,
  "title" | "style" | "theme" | "summary" | "isbn" | "coverStyle" | "backStyle">;

export interface DraftRevisionBase {
  revision: number;
  createdAt: string;
  /** Inner page count only; cover and back page are always additional. */
  pageCount: number;
  label?: string;
  pinned: boolean;
  contentHash?: string;
}

export interface DraftRevision extends DraftRevisionBase {
  /** Older revisions have no style snapshot and can only restore page content. */
  meta?: RevisionMeta;
  pages: DraftRevisionPage[];
}

export interface DraftRevisionSummary extends DraftRevisionBase {
  preview: string;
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
  /** Cover-page overrides; unset fields fall back to the admin defaults. */
  coverStyle?: BookPageStyleOverrides;
  /** Back-cover overrides, with the same fallback rule. */
  backStyle?: BookPageStyleOverrides;
  /** Characters chosen for this draft only; the story text is never changed. */
  characters: DraftCharacter[];
  /** Illustration style shared by every page of this draft. */
  style: IllustrationStyle;
  /** The live working copy, including server-managed illustration state. */
  pages: DraftPage[];
  /** Frozen text/style snapshots. The newest entry is the current version base. */
  revisions: DraftRevision[];
  createdAt: string;
  updatedAt: string;
}

/** API view: live pages plus lightweight revision summaries and resolved styles. */
export type StoryDraftView = Omit<StoryDraft, "revisions"> & {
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
};

type EditableStoryDraft = Omit<StoryDraft, "revisions"> & {
  revisions: DraftRevisionBase[];
};

export const DRAFT_REVISION_LIMIT = 20;
export const DRAFT_PINNED_REVISION_LIMIT = 50;
export const DRAFT_REVISION_LABEL_MAX_LENGTH = 20;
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

export function countInnerPages(pages: Array<Pick<DraftPage, "kind">>) {
  return pages.filter((page) => page.kind === "inner").length;
}

/** The latest version number with the live working pages, not a frozen snapshot. */
export function currentRevision(draft: {
  pages: DraftPage[];
  revisions: DraftRevisionBase[];
}): DraftRevisionBase & { pages: DraftPage[]; pageCount: number } {
  const latest = draft.revisions[draft.revisions.length - 1];
  return { ...latest, pageCount: countInnerPages(draft.pages), pages: draft.pages };
}

export function pageCharacters(draft: Pick<StoryDraft, "characters">, page: DraftPage) {
  if (page.characterIds === undefined) return draft.characters;
  const selected = new Set(page.characterIds);
  return draft.characters.filter(character => selected.has(character.id));
}

export function revisionMeta(draft: RevisionMeta): RevisionMeta {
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

/** Removes every illustration/task field before a page enters frozen history. */
export function freezeRevisionPages(pages: DraftPage[]): DraftRevisionPage[] {
  return pages.map(({
    imageUrl: _imageUrl,
    imageStatus: _imageStatus,
    imageJobId: _imageJobId,
    imageStartedAt: _imageStartedAt,
    imageError: _imageError,
    ...page
  }) => ({ ...page, characterIds: page.characterIds ? [...page.characterIds] : undefined }));
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => [key, stableValue(entry)]));
  }
  return value;
}

function fnv1a(value: string, seed: number) {
  let hash = seed;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/** Browser-safe double FNV-1a; this module is imported by client components. */
export function revisionContentHash(meta: RevisionMeta, pages: DraftRevisionPage[]) {
  const serialized = JSON.stringify(stableValue({ meta, pages, pageCount: countInnerPages(pages) }));
  return `${fnv1a(serialized, 0x811c9dc5)}${fnv1a(serialized, 0x9e3779b9)}`;
}

function existingRevisionHash(revision: DraftRevision, fallbackMeta: RevisionMeta) {
  return revision.contentHash ?? revisionContentHash(revision.meta ?? fallbackMeta, revision.pages);
}

function trimRevisions(revisions: DraftRevision[]) {
  const automatic = revisions.filter(revision => !revision.pinned).slice(-DRAFT_REVISION_LIMIT);
  const pinned = revisions.filter(revision => revision.pinned);
  return [...automatic, ...pinned].sort((left, right) => left.revision - right.revision);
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
  const meta: RevisionMeta = {
    title: normalizeDraftTitle(title, FALLBACK_DRAFT_TITLE),
    style: typeof style === "string" && style.trim() ? style : DEFAULT_STYLE_PRESET_ID,
    theme: typeof theme === "string" && theme.trim() ? theme : DEFAULT_BOOK_THEME_ID,
    summary: normalizeBookSummary(summary),
    isbn: normalizeBookIsbn(isbn),
  };
  const snapshot = freezeRevisionPages(pages);
  return {
    id,
    ...meta,
    characters: [],
    pages,
    revisions: [
      {
        revision: 1,
        createdAt: now,
        pageCount: countInnerPages(snapshot),
        pinned: false,
        contentHash: revisionContentHash(meta, snapshot),
        meta,
        pages: snapshot,
      },
    ],
    createdAt: now,
    updatedAt: now,
  };
}

/** Autosave changes only the live pages; all frozen revisions stay untouched. */
export function applyDraftPages<T extends { pages: DraftPage[]; updatedAt: string }>(
  draft: T,
  pages: DraftPage[],
  now = new Date().toISOString(),
): T {
  return { ...draft, pages, updatedAt: now };
}

export type DraftSnapshotOptions = {
  label?: string;
  pinned?: boolean;
  /** Restore always appends, even when the restored content equals the newest. */
  force?: boolean;
};

/** Appends a deduplicated snapshot and reports whether a new row was created. */
export function createDraftSnapshot(
  draft: StoryDraft,
  pages?: DraftPage[],
  now = new Date().toISOString(),
  options: DraftSnapshotOptions = {},
): { draft: StoryDraft; created: boolean; duplicateOf?: number } {
  const working = pages
    ? applyDraftPages(draft, pages, now)
    : { ...draft, updatedAt: now };
  const latest = working.revisions[working.revisions.length - 1];
  const meta = revisionMeta(working);
  const snapshot = freezeRevisionPages(working.pages);
  const contentHash = revisionContentHash(meta, snapshot);
  if (!options.force && latest && existingRevisionHash(latest, meta) === contentHash) {
    return { draft: working, created: false, duplicateOf: latest.revision };
  }
  const label = options.label?.trim() || undefined;
  const revision: DraftRevision = {
    revision: (latest?.revision ?? 0) + 1,
    createdAt: now,
    pageCount: countInnerPages(snapshot),
    ...(label ? { label } : {}),
    pinned: options.pinned ?? false,
    contentHash,
    meta,
    pages: snapshot,
  };
  return {
    draft: { ...working, revisions: trimRevisions([...working.revisions, revision]) },
    created: true,
  };
}

/** Compatibility wrapper for callers that only need the resulting draft. */
export function appendDraftRevision(
  draft: StoryDraft,
  pages?: DraftPage[],
  now = new Date().toISOString(),
  options: DraftSnapshotOptions = {},
): StoryDraft {
  return createDraftSnapshot(draft, pages, now, options).draft;
}

/**
 * Restores text, descriptions, page cast and (when present) styles. Images are
 * inherited by stable page id from the live pages; history is appended to.
 */
export function restoreDraftRevision(
  draft: StoryDraft,
  revision: number,
  now = new Date().toISOString(),
): StoryDraft {
  const source = draft.revisions.find((item) => item.revision === revision);
  if (!source) return draft;
  const liveById = new Map(draft.pages.map(page => [page.id, page]));
  const validCharacters = new Set(draft.characters.map(character => character.id));
  const pages = source.pages.map((saved): DraftPage => {
    const live = liveById.get(saved.id);
    return {
      ...saved,
      ...(saved.characterIds === undefined ? {} : {
        characterIds: saved.characterIds.filter(id => validCharacters.has(id)),
      }),
      imageStatus: live?.imageStatus ?? "empty",
      ...(live?.imageUrl !== undefined ? { imageUrl: live.imageUrl } : {}),
      ...(live?.imageJobId !== undefined ? { imageJobId: live.imageJobId } : {}),
      ...(live?.imageStartedAt !== undefined ? { imageStartedAt: live.imageStartedAt } : {}),
      ...(live?.imageError !== undefined ? { imageError: live.imageError } : {}),
    };
  });
  const restored: StoryDraft = {
    ...draft,
    ...(source.meta ? {
      ...source.meta,
      // An absent override in the snapshot means "use global defaults", not
      // "keep the override that happens to be current now".
      coverStyle: source.meta.coverStyle,
      backStyle: source.meta.backStyle,
    } : {}),
    pages,
    updatedAt: now,
  };
  return appendDraftRevision(restored, undefined, now, { force: true });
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

/** Reconciles the cast and records the automatic inner-page associations. */
export function withRecognizedCharacters<T extends EditableStoryDraft>(
  draft: T,
  recognized: RecognizedDraftCharacter[],
  now = new Date().toISOString(),
): T {
  const incoming = recognized.map(character => ({
    id: createWorkspaceId("char"),
    name: character.name,
    recognizedName: character.name,
    role: character.role,
    appearance: character.appearance?.trim() || undefined,
    source: "story" as const,
  }));
  const characters = reconcileDraftCharacters(draft.characters, incoming);
  const byRecognizedName = new Map(characters.map(character => [character.recognizedName, character]));
  const charactersById = new Map(characters.map(character => [character.id, character]));
  const pages = currentRevision(draft).pages.map(page => {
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
  return applyDraftPages({ ...draft, characters, updatedAt: now }, pages, now);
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
  return [...drafts].sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
  );
}
