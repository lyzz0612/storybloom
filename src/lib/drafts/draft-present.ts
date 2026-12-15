import "server-only";

import { getBookLabel, resolvedBookStyleTokens } from "@/lib/book-style-presets";
import type { StoryDraft, StoryDraftView } from "./draft-model";

/** Adds the resolved page style and the current label to a draft API response. */
export function presentDraft(draft: StoryDraft): StoryDraftView {
  return {
    ...draft,
    layoutStyle: resolvedBookStyleTokens(draft.theme),
    label: getBookLabel(),
  };
}
