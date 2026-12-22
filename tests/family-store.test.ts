import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

let dataRoot = "";
const USER = "11111111-1111-4111-8111-111111111111";
const OTHER = "33333333-3333-4333-8333-333333333333";
const CHARACTER = "22222222-2222-4222-8222-222222222222";

async function load() {
  vi.resetModules();
  return {
    sqlite: await import("@/lib/db/sqlite"),
    family: await import("@/lib/family/family-store"),
    voice: await import("@/lib/family/family-voice-store"),
  };
}

beforeEach(async () => {
  dataRoot = await mkdtemp(path.join(os.tmpdir(), "storybloom-family-"));
  vi.stubEnv("STORYBLOOM_DATA_DIR", dataRoot);
  vi.stubEnv("STORYBLOOM_DB_PATH", path.join(dataRoot, "db", "test.sqlite"));
  vi.stubEnv("STORYBLOOM_MEDIA_DIR", path.join(dataRoot, "media"));
});

afterEach(async () => {
  (await import("@/lib/db/sqlite")).closeDatabase();
  vi.unstubAllEnvs();
  await rm(dataRoot, { recursive: true, force: true });
});

const base = {
  id: CHARACTER,
  display_name: "妈妈",
  relationship: "妈妈",
  kind: "person" as const,
  description: "短发，戴眼镜",
  cartoonize: true,
  status: "draft",
};

describe("family store", () => {
  it("upserts, lists and isolates characters by owner", async () => {
    const { family } = await load();
    const created = family.upsertFamilyCharacter(USER, base);
    expect(created).toMatchObject({ id: CHARACTER, profile_id: USER, cartoonize: true, kind: "person" });

    family.upsertFamilyCharacter(USER, { ...base, display_name: "妈妈二号" });
    expect(family.listFamilyCharacters(USER)).toHaveLength(1);
    expect(family.listFamilyCharacters(USER)[0].display_name).toBe("妈妈二号");
    expect(family.listFamilyCharacters(OTHER)).toEqual([]);
    expect(() => family.upsertFamilyCharacter(OTHER, base)).toThrow(family.FamilyStoreError);
    expect(family.getFamilyCharacter(OTHER, CHARACTER)).toBeNull();
  });

  it("rejects photo paths outside the owner's directory", async () => {
    const { family } = await load();
    expect(() =>
      family.upsertFamilyCharacter(USER, { ...base, source_photo_path: `${OTHER}/${CHARACTER}/source.webp` }),
    ).toThrow(family.FamilyStoreError);
    expect(() =>
      family.upsertFamilyCharacter(USER, { ...base, source_photo_path: `${USER}/../x/source.webp` }),
    ).toThrow(family.FamilyStoreError);
  });

  it("stores the photo under the media tree and serves it through the media route", async () => {
    const { family } = await load();
    family.upsertFamilyCharacter(USER, base);
    const stored = await family.saveFamilyPhoto({
      userId: USER,
      characterId: CHARACTER,
      name: "source",
      bytes: Buffer.from([1, 2, 3]),
      contentType: "image/png",
    });
    expect(stored).toBe(`${USER}/${CHARACTER}/source.png`);
    const row = family.upsertFamilyCharacter(USER, { ...base, source_photo_path: stored });
    const urls = family.familyPhotoUrls([row]);
    expect(urls[stored]).toMatch(new RegExp(`^/api/media/family-photos/${USER}/${CHARACTER}/source\\.png\\?v=`));
    await expect(
      family.saveFamilyPhoto({ userId: USER, characterId: CHARACTER, name: "source", bytes: Buffer.from([1]), contentType: "image/gif" }),
    ).rejects.toMatchObject({ status: 415 });
  });

  it("claims canonical generation atomically and records failures", async () => {
    const { family } = await load();
    family.upsertFamilyCharacter(USER, base);
    expect(family.claimCanonicalGeneration(USER, CHARACTER, 0, 5)).toBe(1);
    expect(family.claimCanonicalGeneration(USER, CHARACTER, 0, 5)).toBeNull();
    family.finishCanonicalGeneration(USER, CHARACTER, { ok: false, message: "boom", generationCount: 0 });
    expect(family.getFamilyCharacter(USER, CHARACTER)).toMatchObject({
      status: "failed",
      error_message: "boom",
      canonical_generation_count: 0,
    });
  });

  it("deletes the character's files, voice and row", async () => {
    const { family, voice } = await load();
    family.upsertFamilyCharacter(USER, base);
    await family.saveFamilyPhoto({ userId: USER, characterId: CHARACTER, name: "source", bytes: Buffer.from([1]), contentType: "image/webp" });
    voice.bindFamilyVoiceSample({ userId: USER, characterId: CHARACTER, sampleAudioPath: `${USER}/${CHARACTER}/a.wav`, sampleSha256: "a".repeat(64) });

    await expect(family.deleteFamilyCharacter(USER, CHARACTER)).resolves.toBe(true);
    expect(family.getFamilyCharacter(USER, CHARACTER)).toBeNull();
    expect(voice.getFamilyCharacterVoiceRow(USER, CHARACTER)).toBeNull();
    await expect(stat(path.join(dataRoot, "media", "family-photos", USER, CHARACTER))).rejects.toMatchObject({ code: "ENOENT" });
  });
});

describe("preset groups", () => {
  it("keeps relationship optional and files presets under a group", async () => {
    const { family } = await load();
    const created = family.upsertFamilyCharacter(USER, {
      id: CHARACTER,
      display_name: "小恐龙阿宝",
      kind: "pet",
      description: "墨绿色，背上有三排刺",
    });
    expect(created).toMatchObject({ relationship: "", group_id: null, kind: "pet" });

    const group = family.createCharacterGroup(USER, "恐龙故事");
    const grouped = family.upsertFamilyCharacter(USER, {
      id: CHARACTER,
      display_name: "小恐龙阿宝",
      group_id: group.id,
      kind: "pet",
    });
    expect(grouped.group_id).toBe(group.id);
    expect(family.listCharacterGroups(USER)).toMatchObject([
      { id: group.id, name: "恐龙故事", character_count: 1 },
    ]);
  });

  it("renames groups, rejects duplicates and only detaches presets on delete", async () => {
    const { family } = await load();
    family.upsertFamilyCharacter(USER, base);
    const first = family.createCharacterGroup(USER, "第一组");
    const second = family.createCharacterGroup(USER, "第二组");
    expect(() => family.createCharacterGroup(USER, "第一组")).toThrow(family.FamilyStoreError);
    family.upsertFamilyCharacter(USER, { ...base, group_id: first.id });

    expect(family.renameCharacterGroup(USER, first.id, "恐龙故事")).toMatchObject({
      name: "恐龙故事",
      character_count: 1,
    });
    expect(() => family.renameCharacterGroup(USER, second.id, "恐龙故事")).toThrow(
      family.FamilyStoreError,
    );

    expect(family.deleteCharacterGroup(USER, first.id)).toBe(true);
    expect(family.getFamilyCharacter(USER, CHARACTER)).toMatchObject({ group_id: null });
    expect(family.listCharacterGroups(USER)).toHaveLength(1);
  });

  it("rejects a group owned by someone else", async () => {
    const { family } = await load();
    const group = family.createCharacterGroup(OTHER, "别人的组");
    expect(() =>
      family.upsertFamilyCharacter(USER, { ...base, group_id: group.id }),
    ).toThrow(family.FamilyStoreError);
  });
});

describe("family voice store", () => {
  it("binds one sample per character and reports the replaced one", async () => {
    const { voice } = await load();
    const first = voice.bindFamilyVoiceSample({ userId: USER, characterId: CHARACTER, sampleAudioPath: `${USER}/${CHARACTER}/a.wav`, sampleSha256: "a".repeat(64) });
    expect(first).toEqual([]);
    const second = voice.bindFamilyVoiceSample({ userId: USER, characterId: CHARACTER, sampleAudioPath: `${USER}/${CHARACTER}/b.wav`, sampleSha256: "b".repeat(64) });
    expect(second).toEqual([`${USER}/${CHARACTER}/a.wav`]);
    expect(voice.listFamilyCharacterVoiceRows(USER)).toHaveLength(1);
    expect(voice.getFamilyCharacterVoiceRow(USER, CHARACTER)).toMatchObject({
      status: "ready",
      sample_audio_path: `${USER}/${CHARACTER}/b.wav`,
    });
    expect(voice.listFamilyCharacterVoiceRows(OTHER)).toEqual([]);
  });

  it("deletes the bound sample file and binding", async () => {
    const { voice } = await load();
    const media = await import("@/lib/media/media-store");
    const samplePath = `${USER}/${CHARACTER}/a.wav`;
    await media.writeMediaObject({ bucket: "family-voice-samples", path: samplePath, data: Buffer.from([1]) });
    voice.bindFamilyVoiceSample({ userId: USER, characterId: CHARACTER, sampleAudioPath: samplePath, sampleSha256: "a".repeat(64) });

    await expect(voice.deleteFamilyVoice(USER, CHARACTER)).resolves.toBe(true);
    expect(voice.getFamilyCharacterVoiceRow(USER, CHARACTER)).toBeNull();
    await expect(readdir(path.join(dataRoot, "media", "family-voice-samples", USER, CHARACTER))).resolves.toEqual([]);
  });
});