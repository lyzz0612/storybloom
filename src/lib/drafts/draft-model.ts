/**
 * A draft is the working copy that turns story text into pages: character
 * setup, cover, inner pages, and back page. Autosave edits the newest
 * revision in place; restoring an older revision appends a new one so history
 * is never rewritten in place.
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
  revisions: DraftRevision[];
  createdAt: string;
  updatedAt: string;
}

/** API view of a draft: the stored preset references plus their resolved values. */
export interface StoryDraftView extends StoryDraft {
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

export function pageCharacters(draft: StoryDraft, page: DraftPage) {
  if (page.characterIds === undefined) return draft.characters;
  const selected = new Set(page.characterIds);
  return draft.characters.filter(character => selected.has(character.id));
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
  return {
    id,
    title: normalizeDraftTitle(title, FALLBACK_DRAFT_TITLE),
    theme: typeof theme === "string" && theme.trim() ? theme : DEFAULT_BOOK_THEME_ID,
    summary: normalizeBookSummary(summary),
    isbn: normalizeBookIsbn(isbn),
    characters: [],
    style: typeof style === "string" && style.trim() ? style : DEFAULT_STYLE_PRESET_ID,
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

export type RecognizedDraftCharacter = Pick<DraftCharacter, "name" | "role" | "appearance"> & {
  /** One-based inner-page numbers where this character appears. */
  pages: number[];
};

/** Reconciles the cast and records the automatic inner-page associations. */
export function withRecognizedCharacters(
  draft: StoryDraft,
  recognized: RecognizedDraftCharacter[],
  now = new Date().toISOString(),
): StoryDraft {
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
