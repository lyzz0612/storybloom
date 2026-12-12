/**
 * Characters belong to a draft, not to a story: the same text can be illustrated
 * with different casts. A character either comes from the story text, from the
 * family character library, or was typed by hand.
 */
import { createWorkspaceId } from "@/lib/workspace-db";
import { analyzeStoryProtagonist, normalizeCharacterName } from "@/lib/story-input";

export type DraftCharacterRole =
  | "child"
  | "parent"
  | "grandparent"
  | "sibling"
  | "pet"
  | "other";

export type DraftCharacterSource = "story" | "library" | "manual";

export interface DraftCharacter {
  id: string;
  name: string;
  role: DraftCharacterRole;
  /** Free-form visual notes used by the illustration prompt. */
  appearance?: string;
  /** Set when the character is linked to a family library entry. */
  familyCharacterId?: string;
  source: DraftCharacterSource;
}

export const DRAFT_CHARACTER_ROLE_LABELS: Record<DraftCharacterRole, string> = {
  child: "孩子",
  parent: "家长",
  grandparent: "祖辈",
  sibling: "兄弟姐妹",
  pet: "宠物",
  other: "其他",
};

export const DRAFT_CHARACTER_LIMIT = 6;

const RELATIONSHIP_CAST: Array<{ word: string; role: DraftCharacterRole }> = [
  { word: "妈妈", role: "parent" },
  { word: "爸爸", role: "parent" },
  { word: "母亲", role: "parent" },
  { word: "父亲", role: "parent" },
  { word: "爷爷", role: "grandparent" },
  { word: "奶奶", role: "grandparent" },
  { word: "外公", role: "grandparent" },
  { word: "外婆", role: "grandparent" },
  { word: "姥姥", role: "grandparent" },
  { word: "姥爷", role: "grandparent" },
  { word: "哥哥", role: "sibling" },
  { word: "姐姐", role: "sibling" },
  { word: "弟弟", role: "sibling" },
  { word: "妹妹", role: "sibling" },
  { word: "小狗", role: "pet" },
  { word: "小猫", role: "pet" },
  { word: "老师", role: "other" },
  { word: "朋友", role: "other" },
];

function characterKey(name: string) {
  return normalizeCharacterName(name);
}

export function hasDraftCharacter(draftCharacters: DraftCharacter[], name: string) {
  const key = characterKey(name);
  return draftCharacters.some((character) => characterKey(character.name) === key);
}

/**
 * Reads the cast straight out of the story: the protagonist name plus any
 * relationship words that actually appear. Nothing is invented — when the text
 * never names anyone, the returned list is empty.
 */
export function extractCharactersFromStory(
  text: string,
  { limit = DRAFT_CHARACTER_LIMIT }: { limit?: number } = {},
): DraftCharacter[] {
  // Page breaks are an artifact of the storyboard, not a pause in the story:
  // drop them so a name split across pages is still recognised.
  const normalized = text
    .replace(/\r\n?/g, "\n")
    .replace(/\n+/g, "")
    .trim();
  if (!normalized) return [];

  const characters: DraftCharacter[] = [];
  const protagonist = analyzeStoryProtagonist(normalized, "zh");
  if (protagonist.candidateName) {
    characters.push({
      id: createWorkspaceId("char"),
      name: protagonist.candidateName,
      role: "child",
      source: "story",
    });
  }

  const mentions = RELATIONSHIP_CAST.map((entry) => ({
    ...entry,
    index: normalized.indexOf(entry.word),
  }))
    .filter((entry) => entry.index >= 0)
    .sort((a, b) => a.index - b.index);

  mentions.forEach((mention) => {
    if (characters.length >= limit) return;
    if (hasDraftCharacter(characters, mention.word)) return;
    characters.push({
      id: createWorkspaceId("char"),
      name: mention.word,
      role: mention.role,
      source: "story",
    });
  });

  return characters.slice(0, limit);
}

export function mergeDraftCharacters(
  current: DraftCharacter[],
  incoming: DraftCharacter[],
  { limit = DRAFT_CHARACTER_LIMIT }: { limit?: number } = {},
) {
  const merged = [...current];
  incoming.forEach((character) => {
    if (merged.length >= limit) return;
    const sameLibraryCharacter =
      character.familyCharacterId &&
      merged.some((item) => item.familyCharacterId === character.familyCharacterId);
    if (sameLibraryCharacter || hasDraftCharacter(merged, character.name)) return;
    merged.push(character);
  });
  return merged;
}

export function createLibraryDraftCharacter(input: {
  id: string;
  display_name: string;
  relationship: string;
  kind: "person" | "pet";
  description?: string | null;
}): DraftCharacter {
  return {
    id: createWorkspaceId("char"),
    name: input.display_name.trim(),
    role: input.kind === "pet" ? "pet" : roleFromRelationship(input.relationship),
    appearance: input.description?.trim() || undefined,
    familyCharacterId: input.id,
    source: "library",
  };
}

function roleFromRelationship(relationship: string): DraftCharacterRole {
  const label = relationship.trim();
  if (!label) return "other";
  if (/狗|猫|宠/.test(label)) return "pet";
  if (/爷爷|奶奶|外公|外婆|姥姥|姥爷|祖/.test(label)) return "grandparent";
  if (/哥|姐|弟|妹/.test(label)) return "sibling";
  if (/爸|妈|父|母/.test(label)) return "parent";
  if (/孩子|女儿|儿子|宝宝/.test(label)) return "child";
  return "other";
}
