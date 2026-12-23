import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDatabase } from "@/lib/db/sqlite";
import { createDraft, getDraft, updateDraft } from "@/lib/drafts/draft-store";
import { currentRevision } from "@/lib/drafts/draft-model";
import { recognizeDraftCharactersIfEmpty } from "@/lib/draft-cast";
import { recognizeStoryCharacters } from "@/lib/story-character-recognition";

vi.mock("@/lib/story-character-recognition", () => ({ recognizeStoryCharacters: vi.fn() }));

let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "storybloom-cast-"));
  vi.stubEnv("STORYBLOOM_DATA_DIR", root);
  vi.stubEnv("STORYBLOOM_DB_PATH", path.join(root, "test.sqlite"));
  vi.stubEnv("STORYBLOOM_MEDIA_DIR", path.join(root, "media"));
  vi.mocked(recognizeStoryCharacters).mockReset();
});

afterEach(async () => {
  closeDatabase();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

describe("automatic draft character recognition", () => {
  it("recognizes once into an empty cast", async () => {
    vi.mocked(recognizeStoryCharacters).mockResolvedValue([
      { name: "小满", role: "child", appearance: "短发", pages: [1] },
    ]);
    const draft = createDraft("alice", { title: "星星", innerTexts: ["小满在公园里跑。"] })!;
    const result = await recognizeDraftCharactersIfEmpty("alice", draft);

    expect(result.characters.map((character) => character.name)).toEqual(["小满"]);
    expect(getDraft("alice", draft.id)!.characters[0]).toMatchObject({
      name: "小满",
      appearance: "短发",
      source: "story",
    });
    expect(currentRevision(result).pages[1].characterIds).toEqual([result.characters[0].id]);
    expect(recognizeStoryCharacters).toHaveBeenCalledWith("小满在公园里跑。", {
      pageTexts: ["小满在公园里跑。"],
    });
  });

  it("skips recognition when the draft already has characters", async () => {
    const draft = createDraft("alice", { title: "星星", innerTexts: ["小满在公园里跑。"] })!;
    updateDraft("alice", draft.id, {
      characters: [{ id: "char_existing", name: "小满", role: "child", source: "story" }],
    });
    const result = await recognizeDraftCharactersIfEmpty("alice", getDraft("alice", draft.id)!);

    expect(result.characters.map((character) => character.name)).toEqual(["小满"]);
    expect(recognizeStoryCharacters).not.toHaveBeenCalled();
  });

  it("keeps the draft when recognition fails", async () => {
    vi.mocked(recognizeStoryCharacters).mockRejectedValue(new Error("boom"));
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const draft = createDraft("alice", { title: "星星", innerTexts: ["小满在公园里跑。"] })!;
    const result = await recognizeDraftCharactersIfEmpty("alice", draft);

    expect(result.characters).toEqual([]);
    expect(getDraft("alice", draft.id)!.characters).toEqual([]);
    errorSpy.mockRestore();
  });

  it("skips recognition when there is no story text", async () => {
    const draft = createDraft("alice", { title: "星星", innerTexts: ["  "] })!;
    const result = await recognizeDraftCharactersIfEmpty("alice", draft);

    expect(result.characters).toEqual([]);
    expect(recognizeStoryCharacters).not.toHaveBeenCalled();
  });
});
