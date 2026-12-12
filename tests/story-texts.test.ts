import { describe, expect, it } from "vitest";
import {
  STORY_TEXT_TITLE_MAX_LENGTH,
  createStoryTextRecord,
  deriveStoryTextTitle,
  normalizeStoryText,
  sortStoryTexts,
  updateStoryTextRecord,
  type StoryText,
} from "@/lib/story-texts";

describe("deriveStoryTextTitle", () => {
  it("uses the first non-empty line", () => {
    expect(deriveStoryTextTitle("今天小满系好了鞋带\n后面还有很多字")).toBe(
      "今天小满系好了鞋带",
    );
  });

  it("strips a markdown heading marker", () => {
    expect(deriveStoryTextTitle("## 第一双鞋带")).toBe("第一双鞋带");
  });

  it("truncates a long first line", () => {
    const title = deriveStoryTextTitle("长".repeat(80));

    expect(title).toHaveLength(STORY_TEXT_TITLE_MAX_LENGTH + 1);
    expect(title.endsWith("…")).toBe(true);
  });

  it("falls back when the text is blank", () => {
    expect(deriveStoryTextTitle("   \n  ")).toBe("未命名故事");
    expect(deriveStoryTextTitle("", "默认标题")).toBe("默认标题");
  });
});

describe("normalizeStoryText", () => {
  it("unifies line endings and trims the edges", () => {
    expect(normalizeStoryText("\r\n第一行\r\n第二行\r\n")).toBe("第一行\n第二行");
  });
});

describe("createStoryTextRecord", () => {
  it("derives a title and records the source", () => {
    const record = createStoryTextRecord({
      id: "story_1",
      text: "今天小满系好了鞋带",
      source: "pasted",
      now: "2026-01-01T00:00:00.000Z",
    });

    expect(record.title).toBe("今天小满系好了鞋带");
    expect(record.source).toBe("pasted");
    expect(record.createdAt).toBe("2026-01-01T00:00:00.000Z");
    expect(record.updatedAt).toBe("2026-01-01T00:00:00.000Z");
  });

  it("keeps an explicit title", () => {
    const record = createStoryTextRecord({ title: " 我的标题 ", text: "正文" });

    expect(record.title).toBe("我的标题");
  });
});

describe("updateStoryTextRecord", () => {
  it("keeps createdAt and bumps updatedAt", () => {
    const record = createStoryTextRecord({
      id: "story_1",
      text: "第一版",
      now: "2026-01-01T00:00:00.000Z",
    });

    const next = updateStoryTextRecord(
      record,
      { text: "第二版正文" },
      "2026-01-02T00:00:00.000Z",
    );

    expect(next.createdAt).toBe("2026-01-01T00:00:00.000Z");
    expect(next.updatedAt).toBe("2026-01-02T00:00:00.000Z");
    expect(next.text).toBe("第二版正文");
  });

  it("keeps the existing title unless a new one is provided", () => {
    const record = createStoryTextRecord({ id: "story_1", text: "第一版" });

    expect(updateStoryTextRecord(record, { title: "自定标题" }).title).toBe("自定标题");
    expect(updateStoryTextRecord(record, { text: "新的第一行" }).title).toBe("第一版");
  });
});

describe("sortStoryTexts", () => {
  it("puts the most recently updated story first", () => {
    const base: StoryText = {
      id: "a",
      title: "A",
      text: "A",
      source: "written",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    const newer: StoryText = { ...base, id: "b", updatedAt: "2026-02-01T00:00:00.000Z" };

    expect(sortStoryTexts([base, newer]).map((record) => record.id)).toEqual(["b", "a"]);
  });
});
