import "server-only";

import { getBookLabel, getBookPageElementDefaults, resolvedBookStyleTokens } from "@/lib/book-style-presets";
import { resolveBookPageSnapshot, type BookPageSnapshot } from "@/lib/book-layout";
import { withResolvedFontStack, withResolvedPageFonts } from "@/lib/fonts/font-registry";
import type { StoryDraft, StoryDraftView } from "./draft-model";

/**
 * Adds the resolved page styles to a draft API response. Inner pages use the
 * theme preset; the cover and back cover merge this draft's overrides over the
 * global element defaults so an unset field is never left blank. Font stacks
 * (page and per element) are filled here so the browser never looks an id up.
 */
export function presentDraft(draft: StoryDraft): StoryDraftView {
  const layoutStyle = withResolvedFontStack(resolvedBookStyleTokens(draft.theme));
  const label = getBookLabel();
  const pageElements = getBookPageElementDefaults();
  const base: BookPageSnapshot = { ...layoutStyle, label };
  return {
    ...draft,
    layoutStyle,
    label,
    pageElements,
    cover: withResolvedPageFonts(resolveBookPageSnapshot(base, draft.coverStyle, pageElements.cover)),
    back: withResolvedPageFonts(resolveBookPageSnapshot(base, draft.backStyle, pageElements.back)),
  };
}
