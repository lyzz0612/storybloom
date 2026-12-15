import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDatabase } from "@/lib/db/sqlite";
import { buildDraftIllustrationPrompt } from "@/lib/draft-illustration-prompt";
import { buildCharacterReferencePrompt } from "@/lib/character-reference-prompt";
import { buildStoryVisualBible, formatStoryVisualBible } from "@/lib/story-visual-bible";
import { createStylePreset, updateStylePreset } from "@/lib/book-style-presets";
import { STYLE_PRESET_SEEDS } from "@/lib/illustration-style-spines";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "storybloom-style-prompt-"));
  vi.stubEnv("STORYBLOOM_DATA_DIR", root);
  vi.stubEnv("STORYBLOOM_DB_PATH", path.join(root, "test.sqlite"));
  vi.stubEnv("STORYBLOOM_MEDIA_DIR", path.join(root, "media"));
});

afterEach(async () => {
  closeDatabase();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

const draftBase = {
  pageKind: "inner" as const,
  page: 1,
  innerPageCount: 1,
  title: "星星",
  text: "小满在窗边数星星。",
  style: "watercolor",
  characters: [],
};

describe("style presets drive generation prompts", () => {
  it("uses edited style text in draft, character reference, and visual bible prompts", () => {
    updateStylePreset({
      id: "watercolor", name: "新水彩", spine: "NEW_SPINE_TEXT",
      styleLock: "NEW_STYLE_LOCK", palette: "NEW_PALETTE_LOCK",
    });
    expect(buildDraftIllustrationPrompt(draftBase)).toContain("NEW_SPINE_TEXT");
    expect(buildCharacterReferencePrompt({ name: "小满", role: "child", style: "watercolor" }))
      .toContain("NEW_SPINE_TEXT");
    const bible = buildStoryVisualBible({
      theme: "family", style: "watercolor", familyCharacters: [],
    });
    expect(bible.seriesStyleLock).toBe("NEW_STYLE_LOCK");
    expect(bible.paletteLock).toBe("NEW_PALETTE_LOCK");
    expect(formatStoryVisualBible(bible)).toContain("NEW_STYLE_LOCK");
  });

  it("supports a newly added style preset and falls back to the default for unknown ids", () => {
    const created = createStylePreset({
      name: "像素风", spine: "PIXEL_SPINE", styleLock: "PIXEL_LOCK", palette: "PIXEL_PALETTE",
    });
    expect(buildDraftIllustrationPrompt({ ...draftBase, style: created.id })).toContain("PIXEL_SPINE");
    const fallback = buildDraftIllustrationPrompt({ ...draftBase, style: "missing-style" });
    const seed = STYLE_PRESET_SEEDS.find((preset) => preset.id === "watercolor")!;
    expect(fallback).toContain(seed.spine);
  });
});
