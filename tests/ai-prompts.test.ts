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
  resolvePromptTimeoutMs,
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
      descriptionLine: "画面描述：小船出发了。",
      textLine: "页面文字：小船出发了。",
      shot: "开场",
      titleLine: "",
      castLine: "角色：小满（儿童主角）。",
      compositionRules: "以故事场景为先的构图。",
      styleSpine: "水彩风格",
    });

    expect(resolved.system).toContain("画面描述：小船出发了。");
    expect(resolved.system).toContain("页面文字：小船出发了。");
    expect(resolved.system).toContain("角色：小满（儿童主角）。");
    expect(resolved.system).toContain("水彩风格");
    expect(resolved.output).toBe("");
  });

  it("rejects unknown categories and empty text", () => {
    expect(() => savePromptOverride({ id: "unknown", system: "x" })).toThrow();
    expect(() => savePromptOverride({ id: "story_text", system: "   " })).toThrow();
  });

  it("stores a per-category timeout in seconds and clears it back to the default", () => {
    const fallback = listAdminPrompts().find((item) => item.id === "page_description")!;
    expect(fallback.timeoutDefaultSeconds).toBe(90);
    expect(fallback.timeoutSeconds).toBeUndefined();
    expect(resolvePromptTimeoutMs("page_description")).toBe(90_000);

    savePromptOverride({ id: "page_description", timeoutSeconds: "30" });
    expect(resolvePromptTimeoutMs("page_description")).toBe(30_000);
    expect(listAdminPrompts().find((item) => item.id === "page_description")).toMatchObject({
      timeoutSeconds: 30,
      timeoutDefaultSeconds: 90,
    });

    savePromptOverride({ id: "page_description", timeoutSeconds: null });
    expect(resolvePromptTimeoutMs("page_description")).toBe(90_000);
  });

  it("validates timeout values and skips image categories", () => {
    expect(() => savePromptOverride({ id: "page_description", timeoutSeconds: "1" })).toThrow();
    expect(() => savePromptOverride({ id: "page_description", timeoutSeconds: "601" })).toThrow();
    expect(() => savePromptOverride({ id: "page_description", timeoutSeconds: "abc" })).toThrow();
    expect(() => savePromptOverride({ id: "draft_illustration", timeoutSeconds: "30" })).toThrow();
    expect(listAdminPrompts().find((item) => item.id === "draft_illustration")!.timeoutDefaultSeconds)
      .toBeUndefined();
  });

  it("keeps the prompt text when only the timeout changes", () => {
    savePromptOverride({ id: "page_description", system: "自定义画面描述" });
    savePromptOverride({ id: "page_description", timeoutSeconds: "45" });
    const item = listAdminPrompts().find((entry) => entry.id === "page_description")!;

    expect(item.system).toBe("自定义画面描述");
    expect(item.timeoutSeconds).toBe(45);
  });
});
