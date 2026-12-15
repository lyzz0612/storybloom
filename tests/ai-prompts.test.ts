import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDatabase } from "@/lib/db/sqlite";
import {
  PROMPT_DEFINITIONS,
  listAdminPrompts,
  renderPromptTemplate,
  resolvePrompt,
  savePromptOverride,
} from "@/lib/ai/prompts";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "storybloom-prompts-"));
  vi.stubEnv("STORYBLOOM_DATA_DIR", root);
  vi.stubEnv("STORYBLOOM_DB_PATH", path.join(root, "test.sqlite"));
  vi.stubEnv("STORYBLOOM_MEDIA_DIR", path.join(root, "media"));
});

afterEach(async () => {
  closeDatabase();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

describe("ai prompts", () => {
  it("renders placeholders and appends the built-in output format", () => {
    const resolved = resolvePrompt("storybook_board", { pageCount: "5" });

    expect(resolved.editable).toContain("恰好 5 个内页");
    expect(resolved.output).toContain("pages 为 5 条");
    expect(resolved.system).toContain("恰好 5 个内页");
    expect(resolved.system).toContain("只输出 JSON 对象");
  });

  it("keeps unknown placeholders untouched", () => {
    expect(renderPromptTemplate("a {{known}} b {{unknown}}", { known: "x" })).toBe("a x b {{unknown}}");
  });

  it("keeps output format out of the editable default", () => {
    const story = listAdminPrompts().find((item) => item.id === "story_text")!;
    expect(story.defaultSystem).not.toContain("Return only valid JSON");
    expect(story.builtinOutput).toContain("Return only valid JSON");
    const characters = listAdminPrompts().find((item) => item.id === "story_characters")!;
    expect(characters.defaultSystem).not.toContain("只返回 JSON");
    expect(characters.builtinOutput).toContain("只返回 JSON");
  });

  it("lets the admin override the system message but never the built-in output", () => {
    savePromptOverride({ id: "story_text", system: "自定义故事提示词 {{childName}}" });
    const resolved = resolvePrompt("story_text", {
      childName: "童童",
      castIdsExample: "[]",
      protagonistIdExample: "\"story:童童\"",
    });

    expect(resolved.editable).toBe("自定义故事提示词 童童");
    expect(resolved.output).toContain("Return only valid JSON");
    expect(resolved.system).toContain("自定义故事提示词 童童");
    expect(resolved.system).toContain("Return only valid JSON");
    expect(listAdminPrompts().find((item) => item.id === "story_text")).toMatchObject({
      overridden: true,
      system: "自定义故事提示词 {{childName}}",
    });
  });

  it("resets to the built-in default", () => {
    savePromptOverride({ id: "page_description", system: "临时" });
    savePromptOverride({ id: "page_description", reset: true });
    const item = listAdminPrompts().find((entry) => entry.id === "page_description")!;

    expect(item.overridden).toBe(false);
    expect(item.system).toBe(item.defaultSystem);
  });

  it("covers every audit category", () => {
    expect(PROMPT_DEFINITIONS.map((item) => item.id).sort()).toEqual([
      "character_reference",
      "draft_board",
      "draft_illustration",
      "family_character",
      "page_description",
      "photo_character",
      "story_character_anchor",
      "story_characters",
      "story_illustration",
      "story_prose",
      "story_text",
      "storybook_board",
    ]);
  });

  it("renders image prompt templates with their placeholders", () => {
    const resolved = resolvePrompt("draft_illustration", {
      sceneLine: "Scene: 小船出发了。",
      shot: "opening beat",
      titleLine: "",
      castLine: "Cast: 小满 (child protagonist).",
      compositionRules: "Story-first composition.",
      styleSpine: "watercolor style",
    });

    expect(resolved.system).toContain("Scene: 小船出发了。");
    expect(resolved.system).toContain("Cast: 小满 (child protagonist).");
    expect(resolved.system).toContain("watercolor style");
    expect(resolved.output).toBe("");
  });

  it("rejects unknown categories and empty text", () => {
    expect(() => savePromptOverride({ id: "unknown", system: "x" })).toThrow();
    expect(() => savePromptOverride({ id: "story_text", system: "   " })).toThrow();
  });
});
