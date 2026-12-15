import { describe, expect, it } from "vitest";
import { buildDraftIllustrationPrompt } from "@/lib/draft-illustration-prompt";
import { STYLE_SPINES } from "@/lib/illustration-style-spines";

const base = {
  pageKind: "inner" as const,
  page: 3,
  innerPageCount: 8,
  title: "第一双鞋带",
  text: "小满蹲下来，把两根鞋带绕成一个圈。",
  style: "watercolor" as const,
  characters: [],
};

describe("buildDraftIllustrationPrompt", () => {
  it("uses the page text as the scene", () => {
    const prompt = buildDraftIllustrationPrompt(base);

    expect(prompt).toContain("Scene: 小满蹲下来，把两根鞋带绕成一个圈。");
    expect(prompt).toContain(STYLE_SPINES.watercolor);
  });

  it("always forbids text inside the illustration", () => {
    expect(buildDraftIllustrationPrompt(base)).toContain("No text, letters, captions");
  });

  it("falls back to the description and then the title", () => {
    expect(
      buildDraftIllustrationPrompt({ ...base, text: "  ", description: "孩子蹲在门口" }),
    ).toContain("Scene: 孩子蹲在门口");
    expect(
      buildDraftIllustrationPrompt({ ...base, text: "", description: undefined }),
    ).toContain("Scene: 第一双鞋带");
  });

  it("varies the shot across inner pages", () => {
    const first = buildDraftIllustrationPrompt({ ...base, page: 1 });
    const last = buildDraftIllustrationPrompt({ ...base, page: 8 });

    expect(first).toContain("opening beat");
    expect(last).toContain("winding down");
    expect(first).not.toBe(last);
  });

  it("uses cover and back compositions", () => {
    expect(buildDraftIllustrationPrompt({ ...base, pageKind: "cover", page: 0 })).toContain(
      "cover composition",
    );
    expect(buildDraftIllustrationPrompt({ ...base, pageKind: "back", page: 9 })).toContain(
      "closing scene",
    );
  });

  it("mentions the title only on the cover", () => {
    expect(
      buildDraftIllustrationPrompt({ ...base, pageKind: "cover", page: 0 }),
    ).toContain("Book title for context only: 第一双鞋带");
    expect(buildDraftIllustrationPrompt(base)).not.toContain("Book title");
  });

  it("locks the cast and their appearance", () => {
    const prompt = buildDraftIllustrationPrompt({
      ...base,
      characters: [
        { name: "小满", role: "child", appearance: "五岁女孩，短发" },
        { name: "妈妈", role: "parent" },
      ],
    });

    expect(prompt).toContain("Cast: 小满 (child protagonist), 妈妈 (parent).");
    expect(prompt).toContain("Keep the same face, hair, age");
    expect(prompt).toContain("小满: 五岁女孩，短发");
  });

  it("mentions when a character has an attached reference image", () => {
    const prompt = buildDraftIllustrationPrompt({
      ...base,
      characters: [
        { name: "小满", role: "child", hasReference: true },
        { name: "妈妈", role: "parent" },
      ],
    });

    expect(prompt).toContain("Reference images are attached for: 小满.");
    expect(prompt).toContain("Cast: 小满 (child protagonist), 妈妈 (parent).");
  });

  it("omits the cast line when no character is chosen", () => {
    expect(buildDraftIllustrationPrompt(base)).not.toContain("Cast:");
  });

  it("switches the style spine", () => {
    const prompt = buildDraftIllustrationPrompt({ ...base, style: "fairytale" });

    expect(prompt).toContain(STYLE_SPINES.fairytale);
    expect(prompt).not.toContain(STYLE_SPINES.cartoon);
  });
});
