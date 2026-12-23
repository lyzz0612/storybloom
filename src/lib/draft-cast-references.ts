import "server-only";

import type { DraftIllustrationInput } from "@/lib/draft-illustration-task";
import { normalizeFamilyCharacterAppearance } from "@/lib/family-character-identity";
import { listFamilyCharacters } from "@/lib/family/family-store";
import type { FamilyCharacterInput } from "@/types";

/**
 * Cast references come from linked family rows or from the draft character's
 * own generated reference image. Unlinked characters without an image are
 * skipped (the caller only gets text descriptions for them).
 */
export function selectDraftCastReferences(
  userId: string,
  characters: DraftIllustrationInput["characters"],
) {
  if (!characters.length) {
    return { familyCharacters: [] as FamilyCharacterInput[], castIds: [] as string[] };
  }

  const rowsById = new Map(listFamilyCharacters(userId).map((row) => [row.id, row]));
  const familyCharacters: FamilyCharacterInput[] = [];
  const castIds: string[] = [];

  characters.forEach((character, index) => {
    const row = character.familyCharacterId ? rowsById.get(character.familyCharacterId) : undefined;
    if (row) {
      const referenceAssetPath = row.cartoonize
        ? row.canonical_photo_path || row.source_photo_path
        : row.source_photo_path || row.canonical_photo_path;
      familyCharacters.push({
        id: row.id,
        name: character.name,
        relation: character.role,
        appearance: normalizeFamilyCharacterAppearance({
          name: character.name,
          relation: character.role,
          appearance: character.appearance?.trim() || row.description?.trim() || `${row.relationship} ${character.name}`,
        }),
        referenceAssetPath: referenceAssetPath || undefined,
        sourceReferenceAssetPath: row.source_photo_path || undefined,
        canonicalReferenceAssetPath:
          row.cartoonize && row.canonical_photo_path ? row.canonical_photo_path : undefined,
        isProtagonist: false,
      });
      castIds.push(row.id);
      return;
    }
    if (character.referenceImage) {
      const id = `draft-${index}`;
      familyCharacters.push({
        id,
        name: character.name,
        relation: character.role,
        appearance: normalizeFamilyCharacterAppearance({
          name: character.name,
          relation: character.role,
          appearance: character.appearance?.trim() || `${character.role} ${character.name}`,
        }),
        referenceAssetPath: character.referenceImage.path,
        referenceBucket: character.referenceImage.bucket,
        isProtagonist: false,
      });
      castIds.push(id);
    }
  });

  return { familyCharacters, castIds };
}
