/**
 * Characters belong to a draft, not to a story: the same text can be illustrated
 * with different casts. A character either comes from the story text, from the
 * family character library, or was typed by hand.
 */
import { createWorkspaceId } from "@/lib/content-id";
import { analyzeStoryProtagonist, normalizeCharacterName } from "@/lib/story-input";

export type DraftCharacterRole =
  | "child"
  | "parent"
  | "grandparent"
  | "sibling"
  | "pet"
  | "other";

export type DraftCharacterSource = "story" | "library" | "manual";

export type DraftCharacterReferenceSource = "library" | "generated" | "uploaded";

const CHARACTER_REFERENCE_SOURCES: ReadonlySet<string> = new Set([
  "library",
  "generated",
  "uploaded",
]);

export const CHARACTER_REFERENCE_BUCKET = "character-references";

export interface DraftCharacterReference {
  bucket: string;
  path: string;
  source: DraftCharacterReferenceSource;
  version?: string;
}

const MEDIA_BUCKET_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

export function isValidCharacterReference(value: unknown): value is DraftCharacterReference {
  if (!value || typeof value !== "object") return false;
  const reference = value as Partial<DraftCharacterReference>;
  if (typeof reference.bucket !== "string" || !MEDIA_BUCKET_PATTERN.test(reference.bucket)) return false;
  if (typeof reference.path !== "string" || !reference.path || reference.path.length > 1024) return false;
  if (reference.path.includes("\\") || reference.path.startsWith("/")) return false;
  if (/^[a-z][a-z0-9+.-]*:/i.test(reference.path)) return false;
  if (reference.path.split("/").some((segment) => !segment || segment === "." || segment === "..")) return false;
  if (
    reference.version !== undefined &&
    (typeof reference.version !== "string" || !/^[0-9a-f]{12}$/.test(reference.version))
  ) return false;
  return (
    typeof reference.source === "string" &&
    CHARACTER_REFERENCE_SOURCES.has(reference.source)
  );
}

export function normalizeCharacterReference(value: unknown): DraftCharacterReference | undefined {
  return isValidCharacterReference(value)
    ? {
        bucket: value.bucket,
        path: value.path,
        source: value.source,
        ...(value.version ? { version: value.version } : {}),
      }
    : undefined;
}

export function characterReferenceMediaUrl(reference: DraftCharacterReference) {
  const path = reference.path.split("/").map(encodeURIComponent).join("/");
  const url = `/api/media/${reference.bucket}/${path}`;
  return reference.version ? `${url}?v=${reference.version}` : url;
}

export interface DraftCharacter {
  id: string;
  name: string;
  /** Original story name, retained when the display name is edited. */
  recognizedName?: string;
  role: DraftCharacterRole;
  /** Free-form visual notes used by the illustration prompt. */
  appearance?: string;
  /** Set when the character is linked to a family library entry. */
  familyCharacterId?: string;
  /** Reference appearance image for this draft character (generated or a library copy). */
  referenceImage?: DraftCharacterReference;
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

/**
 * Re-running recognition reconciles story characters while preserving their
 * configured identity and reference image. Manual and library characters stay
 * in the cast even when the story text does not mention them.
 */
export function reconcileDraftCharacters(
  current: DraftCharacter[],
  incoming: DraftCharacter[],
  { limit = DRAFT_CHARACTER_LIMIT }: { limit?: number } = {},
) {
  const currentByName = new Map<string, DraftCharacter>();
  for (const character of current) {
    for (const name of [character.recognizedName, character.name]) {
      const key = name ? characterKey(name) : "";
      if (key && !currentByName.has(key)) currentByName.set(key, character);
    }
  }
  const preserved = current.filter(character => character.source !== "story");
  const used = new Set<string>();
  const seen = new Set<string>();
  const next: DraftCharacter[] = [];
  for (const character of incoming) {
    const key = characterKey(character.name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const existing = currentByName.get(key);
    if (existing && used.has(existing.id)) continue;
    const reserved = preserved.filter(item => !used.has(item.id)).length;
    if (next.length >= limit || (!existing && next.length + reserved >= limit)) continue;
    if (existing) {
      used.add(existing.id);
      next.push(existing.source === "story"
        ? {
            ...existing,
            role: character.role,
            appearance: character.appearance?.trim() || undefined,
            recognizedName: character.recognizedName ?? character.name,
          }
        : { ...existing, recognizedName: existing.recognizedName ?? character.name });
    } else {
      next.push({ ...character, recognizedName: character.recognizedName ?? character.name });
    }
  }
  for (const character of preserved) {
    if (next.length >= limit) break;
    if (!used.has(character.id)) next.push(character);
  }
  return next;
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
