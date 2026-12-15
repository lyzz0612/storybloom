import { describe, expect, it } from "vitest";
import { buildCharacterReferencePrompt } from "@/lib/character-reference-prompt";
import { STYLE_SPINES } from "@/lib/illustration-style-spines";

describe("buildCharacterReferencePrompt", () => {
  it("describes the character, appearance and style", () => {
    const prompt = buildCharacterReferencePrompt({
      name: "小满",
      role: "child",
      appearance: "五岁女孩，卷卷短发",
      style: "watercolor",
    });

    expect(prompt).toContain("小满");
    expect(prompt).toContain("五岁女孩，卷卷短发");
    expect(prompt).toContain("One character only");
    expect(prompt).toContain(STYLE_SPINES.watercolor);
  });

  it("falls back to a generic look when appearance is empty", () => {
    const prompt = buildCharacterReferencePrompt({
      name: "小狗",
      role: "pet",
      appearance: "  ",
      style: "cartoon",
    });

    expect(prompt).toContain("No specific appearance notes");
    expect(prompt).toContain(STYLE_SPINES.cartoon);
  });
});
