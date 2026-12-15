import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDatabase } from "@/lib/db/sqlite";
import { upsertFamilyCharacter } from "@/lib/family/family-store";
import { selectDraftCastReferences } from "@/lib/draft-cast-references";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "storybloom-cast-ref-"));
  vi.stubEnv("STORYBLOOM_DATA_DIR", root);
  vi.stubEnv("STORYBLOOM_DB_PATH", path.join(root, "test.sqlite"));
  vi.stubEnv("STORYBLOOM_MEDIA_DIR", path.join(root, "media"));
});

afterEach(async () => {
  closeDatabase();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

describe("selectDraftCastReferences", () => {
  it("uses linked family rows and draft reference images, skipping characters without either", () => {
    const familyId = crypto.randomUUID();
    upsertFamilyCharacter("alice", {
      id: familyId,
      display_name: "妈妈",
      relationship: "妈妈",
      kind: "person",
      source_photo_path: `alice/${familyId}/source.webp`,
      cartoonize: false,
      status: "ready",
    });

    const result = selectDraftCastReferences("alice", [
      { name: "妈妈", role: "parent", familyCharacterId: familyId },
      {
        name: "小满",
        role: "child",
        appearance: "短发",
        referenceImage: { bucket: "character-references", path: "alice/draft/char.webp", source: "generated" },
      },
      { name: "小狗", role: "pet" },
    ]);

    expect(result.castIds).toEqual([familyId, "draft-1"]);
    expect(result.familyCharacters).toHaveLength(2);
    expect(result.familyCharacters[0]).toMatchObject({
      id: familyId,
      name: "妈妈",
      referenceAssetPath: `alice/${familyId}/source.webp`,
    });
    expect(result.familyCharacters[1]).toMatchObject({
      id: "draft-1",
      name: "小满",
      referenceAssetPath: "alice/draft/char.webp",
      referenceBucket: "character-references",
    });
  });

  it("falls back to the generated reference when the family row is missing", () => {
    const result = selectDraftCastReferences("alice", [
      {
        name: "小满",
        role: "child",
        familyCharacterId: crypto.randomUUID(),
        referenceImage: { bucket: "character-references", path: "alice/draft/char.webp", source: "generated" },
      },
    ]);

    expect(result.familyCharacters[0]).toMatchObject({
      referenceAssetPath: "alice/draft/char.webp",
      referenceBucket: "character-references",
    });
  });
});
