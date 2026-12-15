import { describe, expect, it } from "vitest";
import { fitBookText, wrapBookText } from "@/lib/books/book-pdf";

describe("wrapBookText", () => {
  it("breaks Chinese text at the estimated glyph width", () => {
    expect(wrapBookText("小满学系鞋带", 40, 80)).toEqual([
      "小满",
      "学系",
      "鞋带",
    ]);
  });

  it("keeps latin words together and respects explicit line breaks", () => {
    expect(wrapBookText("hello world\nagain", 20, 100)).toEqual([
      "hello",
      "world",
      "again",
    ]);
  });

  it("ignores blank lines and empty input", () => {
    expect(wrapBookText(" \n\n ", 32, 200)).toEqual([]);
    expect(wrapBookText("", 32, 200)).toEqual([]);
  });
});

describe("fitBookText", () => {
  it("keeps the largest size that fits inside the height budget", () => {
    const fitted = fitBookText("小满蹲下来系鞋带", {
      maxWidth: 240,
      maxHeight: 160,
      maxSize: 42,
      minSize: 24,
    });

    expect(fitted.size).toBeLessThanOrEqual(42);
    expect(fitted.lines.length * fitted.lineHeight).toBeLessThanOrEqual(160);
  });

  it("shrinks the font before dropping text", () => {
    const text = "她做了一个小兔耳朵，绕过去，再从洞里钻出来。";
    const fitted = fitBookText(text, {
      maxWidth: 320,
      maxHeight: 100,
      maxSize: 42,
      minSize: 20,
    });

    expect(fitted.size).toBeLessThan(42);
    expect(fitted.lines.join("")).toBe(text);
  });

  it("never truncates text, shrinking below the requested minimum if needed", () => {
    const text = "小满".repeat(120);
    const fitted = fitBookText(text, {
      maxWidth: 120,
      maxHeight: 120,
      maxSize: 30,
      minSize: 20,
    });

    expect(fitted.lines.join("")).toBe(text);
    expect(fitted.lines.some((line) => line.endsWith("…"))).toBe(false);
    expect(fitted.lines.length * fitted.lineHeight).toBeLessThanOrEqual(120);
  });

  it("returns no lines for an empty text", () => {
    expect(fitBookText("   ").lines).toEqual([]);
  });
});
