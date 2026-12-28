import "server-only";

import { getBookLabel, getBookPageElementDefaults, resolvedBookStyleTokens } from "@/lib/book-style-presets";
import { resolveBookPageSnapshot, type BookPageSnapshot } from "@/lib/book-layout";
import { withResolvedFontStack, withResolvedPageFonts } from "@/lib/fonts/font-registry";
import {
  countInnerPages,
  revisionNumber,
  summarizeRevision,
  type DraftRevision,
  type DraftRevisionDetail,
  type StoryDraft,
  type StoryDraftView,
} from "./draft-model";

/**
 * Adds the resolved page styles to a draft API response. Inner pages use the
 * theme preset; the cover and back cover merge this draft's overrides over the
 * global element defaults so an unset field is never left blank. Font stacks
 * (page and per element) are filled here so the browser never looks an id up.
 *
 * The editable revision travels in full; the history travels as summaries,
 * because a twenty-version draft is otherwise large enough to be its own
 * response-size problem on every autosave.
 */
export function presentDraft(draft: StoryDraft): StoryDraftView {
  const { revisions, ...rest } = draft;
  return {
    ...rest,
    revision: revisionNumber(draft),
    pageCount: countInnerPages(draft.pages),
    revisions: revisions.map(summarizeRevision),
    ...resolvedStyles(draft),
  };
}

/** One revision in full, for "open this version" without the rest of history. */
export function presentRevision(revision: DraftRevision): DraftRevisionDetail {
  return { ...summarizeRevision(revision), meta: revision.meta, pages: revision.pages };
}

function resolvedStyles(draft: StoryDraft) {
  const layoutStyle = withResolvedFontStack(resolvedBookStyleTokens(draft.theme));
  const label = getBookLabel();
  const pageElements = getBookPageElementDefaults();
  const base: BookPageSnapshot = { ...layoutStyle, label };
  return {
    layoutStyle,
    label,
    pageElements,
    cover: withResolvedPageFonts(resolveBookPageSnapshot(base, draft.coverStyle, pageElements.cover)),
    back: withResolvedPageFonts(resolveBookPageSnapshot(base, draft.backStyle, pageElements.back)),
  };
}
