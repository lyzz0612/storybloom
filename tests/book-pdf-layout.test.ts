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
  it("keeps the largest size that fits inside the line budget", () => {
    const fitted = fitBookText("小满蹲下来系鞋带", {
      maxWidth: 240,
      maxLines: 2,
      maxSize: 42,
      minSize: 24,
    });

    expect(fitted.size).toBeLessThanOrEqual(42);
    expect(fitted.lines.length).toBeLessThanOrEqual(2);
    expect(fitted.truncated).toBe(false);
  });

  it("shrinks the font before dropping text", () => {
    const text = "她做了一个小兔耳朵，绕过去，再从洞里钻出来。";
    const fitted = fitBookText(text, {
      maxWidth: 320,
      maxLines: 2,
      maxSize: 42,
      minSize: 20,
    });

    expect(fitted.size).toBeLessThan(42);
    expect(fitted.lines.length).toBeLessThanOrEqual(2);
  });

  it("marks text that is still too long after the smallest size", () => {
    const fitted = fitBookText("小满".repeat(120), {
      maxWidth: 120,
      maxLines: 1,
      maxSize: 30,
      minSize: 20,
    });

    expect(fitted.truncated).toBe(true);
    expect(fitted.lines).toHaveLength(1);
    expect(fitted.lines[0].endsWith("…")).toBe(true);
  });

  it("returns no lines for an empty text", () => {
    expect(fitBookText("   ").lines).toEqual([]);
  });
});
