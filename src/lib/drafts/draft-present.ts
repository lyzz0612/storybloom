import "server-only";

import { getBookLabel, resolvedBookStyleTokens } from "@/lib/book-style-presets";
import { resolveBookPageSnapshot, type BookPageSnapshot } from "@/lib/book-layout";
import { withResolvedFontStack } from "@/lib/fonts/font-registry";
import type { StoryDraft, StoryDraftView } from "./draft-model";

/**
 * Adds the resolved page styles to a draft API response. Inner pages use the
 * theme preset; the cover and back cover merge this draft's overrides over the
 * global label/preset so an unset field is never left blank. The font stack is
 * filled here so the browser never has to look a font id up.
 */
export function presentDraft(draft: StoryDraft): StoryDraftView {
  const layoutStyle = withResolvedFontStack(resolvedBookStyleTokens(draft.theme));
  const label = getBookLabel();
  const base: BookPageSnapshot = { ...layoutStyle, label };
  return {
    ...draft,
    layoutStyle,
    label,
    cover: withResolvedFontStack(resolveBookPageSnapshot(base, draft.coverStyle)),
    back: withResolvedFontStack(resolveBookPageSnapshot(base, draft.backStyle)),
  };
}
