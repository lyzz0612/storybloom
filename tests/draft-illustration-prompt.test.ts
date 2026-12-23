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
  it("uses the page text line when no picture description is given", () => {
    const prompt = buildDraftIllustrationPrompt(base);

    expect(prompt).toContain("页面文字：小满蹲下来，把两根鞋带绕成一个圈。");
    expect(prompt).not.toContain("画面描述：小满蹲下来");
    expect(prompt).toContain(STYLE_SPINES.watercolor);
  });

  it("always forbids text inside the illustration", () => {
    expect(buildDraftIllustrationPrompt(base)).toContain("画面中不得出现文字、字母、字幕");
  });

  it("falls back to the description and then the title", () => {
    expect(
      buildDraftIllustrationPrompt({ ...base, text: "  ", description: "孩子蹲在门口" }),
    ).toContain("画面描述：孩子蹲在门口");
    expect(
      buildDraftIllustrationPrompt({ ...base, text: "", description: undefined }),
    ).toContain("画面描述：第一双鞋带");
  });

  it("uses the picture description before the page text when both are present", () => {
    const prompt = buildDraftIllustrationPrompt({
      ...base,
      description: "五岁女孩蹲在门口系鞋带，清晨暖光",
    });

    expect(prompt).toContain("画面描述：五岁女孩蹲在门口系鞋带，清晨暖光");
    expect(prompt).toContain("页面文字：小满蹲下来，把两根鞋带绕成一个圈。");
  });

  it("varies the shot across inner pages", () => {
    const first = buildDraftIllustrationPrompt({ ...base, page: 1 });
    const last = buildDraftIllustrationPrompt({ ...base, page: 8 });

    expect(first).toContain("开场");
    expect(last).toContain("收束");
    expect(first).not.toBe(last);
  });

  it("uses cover and back compositions", () => {
    expect(buildDraftIllustrationPrompt({ ...base, pageKind: "cover", page: 0 })).toContain(
      "封面构图",
    );
    expect(buildDraftIllustrationPrompt({ ...base, pageKind: "back", page: 9 })).toContain(
      "封底构图",
    );
  });

  it("mentions the title only on the cover", () => {
    expect(
      buildDraftIllustrationPrompt({ ...base, pageKind: "cover", page: 0 }),
    ).toContain("封面书名仅供参考：第一双鞋带");
    expect(buildDraftIllustrationPrompt(base)).not.toContain("封面书名");
  });

  it("locks the cast and their appearance", () => {
    const prompt = buildDraftIllustrationPrompt({
      ...base,
      characters: [
        { name: "小满", role: "child", appearance: "五岁女孩，短发" },
        { name: "妈妈", role: "parent" },
      ],
    });

    expect(prompt).toContain("角色：小满（儿童主角）, 妈妈（家长）。");
    expect(prompt).toContain("每个角色在整本绘本中保持相同的脸型、发型、年龄");
    expect(prompt).toContain("角色外观备注：小满：五岁女孩，短发");
  });

  it("mentions when a character has an attached reference image", () => {
    const prompt = buildDraftIllustrationPrompt({
      ...base,
      characters: [
        { name: "小满", role: "child", hasReference: true },
        { name: "妈妈", role: "parent" },
      ],
    });

    expect(prompt).toContain("仅以实际附加并标注顺序的图片为准");
    expect(prompt).toContain("角色：小满（儿童主角）, 妈妈（家长）。");
  });

  it("omits the cast line when no character is chosen", () => {
    expect(buildDraftIllustrationPrompt(base)).not.toContain("角色：");
  });

  it("switches the style spine", () => {
    const prompt = buildDraftIllustrationPrompt({ ...base, style: "fairytale" });

    expect(prompt).toContain(STYLE_SPINES.fairytale);
    expect(prompt).not.toContain(STYLE_SPINES.cartoon);
  });
});
