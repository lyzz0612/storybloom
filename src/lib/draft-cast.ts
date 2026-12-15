import "server-only";

import { createWorkspaceId } from "@/lib/content-id";
import { reconcileDraftCharacters, type DraftCharacter, type DraftCharacterRole } from "@/lib/draft-characters";
import { currentRevision, type StoryDraft } from "@/lib/drafts/draft-model";
import { updateDraft } from "@/lib/drafts/draft-store";
import { recognizeStoryCharacters } from "@/lib/story-character-recognition";
import { STORY_TEXT_MAX_LENGTH } from "@/lib/stories/story-text-model";

export function draftStoryText(draft: StoryDraft) {
  return currentRevision(draft).pages
    .filter((page) => page.kind === "inner")
    .map((page) => page.text.trim())
    .filter(Boolean)
    .join("\n")
    .slice(0, STORY_TEXT_MAX_LENGTH);
}

export function recognizedCharactersToDraft(
  recognized: Array<{ name: string; role: DraftCharacterRole; appearance: string }>,
): DraftCharacter[] {
  return recognized.map(({ name, role, appearance }) => ({
    id: createWorkspaceId("char"),
    name,
    role,
    appearance: appearance.trim() || undefined,
    source: "story" as const,
  }));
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
    const recognized = await recognizeStoryCharacters(storyText);
    const characters = reconcileDraftCharacters([], recognizedCharactersToDraft(recognized));
    if (!characters.length) return draft;
    return updateDraft(userId, draft.id, { characters }) ?? draft;
  } catch (error) {
    console.error("[drafts] auto character recognition failed", error);
    return draft;
  }
}
