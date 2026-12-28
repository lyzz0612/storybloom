import "server-only";

import { getBookLabel, getBookPageElementDefaults, resolvedBookStyleTokens } from "@/lib/book-style-presets";
import { resolveBookPageSnapshot, type BookPageSnapshot } from "@/lib/book-layout";
import { withResolvedFontStack, withResolvedPageFonts } from "@/lib/fonts/font-registry";
import type {
  DraftRevision,
  DraftRevisionSummary,
  StoryDraft,
  StoryDraftView,
} from "./draft-model";

/** Shared by HTTP and MCP so revision lists never serialize full page arrays. */
export function presentRevisionSummary(revision: DraftRevision): DraftRevisionSummary {
  const { meta: _meta, pages, ...base } = revision;
  const preview = pages.find(page => page.kind === "inner" && page.text.trim())?.text
    ?? pages.find(page => page.text.trim())?.text
    ?? "";
  return {
    ...base,
    preview: preview.slice(0, 120),
    hasMeta: Boolean(revision.meta),
  };
}

/** Adds resolved page styles and replaces full history with lightweight summaries. */
export function presentDraft(draft: StoryDraft): StoryDraftView {
  const layoutStyle = withResolvedFontStack(resolvedBookStyleTokens(draft.theme));
  const label = getBookLabel();
  const pageElements = getBookPageElementDefaults();
  const base: BookPageSnapshot = { ...layoutStyle, label };
  return {
    ...draft,
    revisions: draft.revisions.map(presentRevisionSummary),
    layoutStyle,
    label,
    pageElements,
    cover: withResolvedPageFonts(resolveBookPageSnapshot(base, draft.coverStyle, pageElements.cover)),
    back: withResolvedPageFonts(resolveBookPageSnapshot(base, draft.backStyle, pageElements.back)),
  };
}
