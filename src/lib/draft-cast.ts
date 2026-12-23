import "server-only";

import { currentRevision, withRecognizedCharacters, type StoryDraft } from "@/lib/drafts/draft-model";
import { updateDraft } from "@/lib/drafts/draft-store";
import { recognizeStoryCharacters } from "@/lib/story-character-recognition";
import { STORY_TEXT_MAX_LENGTH } from "@/lib/stories/story-text-model";

export function draftStoryPageTexts(draft: StoryDraft) {
  return currentRevision(draft).pages
    .filter((page) => page.kind === "inner")
    .map((page) => page.text.trim());
}

export function draftStoryText(draft: StoryDraft) {
  return draftStoryPageTexts(draft)
    .filter(Boolean)
    .join("\n")
    .slice(0, STORY_TEXT_MAX_LENGTH);
}

/**
 * Runs once for a draft created with no characters yet. A failed recognition
 * never blocks draft creation; the user can rerun it from the cast panel.
 */
export async function recognizeDraftCharactersIfEmpty(
  userId: string,
  draft: StoryDraft,
): Promise<StoryDraft> {
  if (draft.characters.length > 0) return draft;
  const storyText = draftStoryText(draft);
  if (!storyText) return draft;
  try {
    const recognized = await recognizeStoryCharacters(storyText, {
      pageTexts: draftStoryPageTexts(draft),
    });
    if (!recognized.length) return draft;
    const next = withRecognizedCharacters(draft, recognized);
    return updateDraft(userId, draft.id, {
      characters: next.characters,
      pages: currentRevision(next).pages,
    }) ?? draft;
  } catch (error) {
    console.error("[drafts] auto character recognition failed", error);
    return draft;
  }
}
