import { describe, expect, it } from "vitest";
import {
  BOOK_LAYOUT,
  BOOK_THEMES,
  DEFAULT_BOOK_THEME_ID,
  getBookTheme,
  normalizeBookIsbn,
  normalizeBookSummary,
  resolveBookThemeId,
  sequenceBookPages,
} from "@/lib/book-layout";

describe("book layout geometry", () => {
  it("uses an A5 page with a 128 × 150 inner image slot", () => {
    expect(BOOK_LAYOUT.pageWidthMm).toBe(148);
    expect(BOOK_LAYOUT.pageHeightMm).toBe(210);
    expect(BOOK_LAYOUT.marginMm).toBe(10);
    expect(BOOK_LAYOUT.imageWidthMm).toBe(128);
    expect(BOOK_LAYOUT.imageHeightMm).toBe(150);
    expect(BOOK_LAYOUT.textZoneHeightMm).toBe(40);
  });

  it("keeps the page height equal to margin + image + text zone + margin", () => {
    expect(
      BOOK_LAYOUT.marginMm + BOOK_LAYOUT.imageHeightMm + BOOK_LAYOUT.textZoneHeightMm + BOOK_LAYOUT.marginMm,
    ).toBe(BOOK_LAYOUT.pageHeightMm);
  });
});

describe("book themes", () => {
  it("resolves unknown or missing ids to the default theme", () => {
    expect(resolveBookThemeId(undefined)).toBe(DEFAULT_BOOK_THEME_ID);
    expect(resolveBookThemeId("missing")).toBe(DEFAULT_BOOK_THEME_ID);
    expect(getBookTheme("missing").id).toBe(DEFAULT_BOOK_THEME_ID);
  });

  it("exposes the presets with unique ids", () => {
    expect(new Set(BOOK_THEMES.map((theme) => theme.id)).size).toBe(BOOK_THEMES.length);
    expect(BOOK_THEMES.some((theme) => theme.id === "default")).toBe(true);
  });

  it("normalizes summary and isbn input", () => {
    expect(normalizeBookSummary("  一段说明  ")).toBe("一段说明");
    expect(normalizeBookSummary("长".repeat(500)).length).toBe(200);
    expect(normalizeBookIsbn(" 978-0 ")).toBe("978-0");
    expect(normalizeBookSummary(undefined)).toBe("");
    expect(normalizeBookIsbn(42)).toBe("");
  });
});

describe("sequenceBookPages", () => {
  const page = (kind: "cover" | "inner" | "back", index: number) => ({ kind, page: index });
  const kinds = (entries: ReturnType<typeof sequenceBookPages>) =>
    entries.map((entry) => (entry.blank ? "blank" : entry.page.kind));

  it("inserts one blank after the cover and one before the back page", () => {
    const entries = sequenceBookPages([page("cover", 0), page("inner", 1), page("back", 2)]);
    expect(kinds(entries)).toEqual(["cover", "blank", "inner", "blank", "back"]);
  });

  it("keeps blank positions when inner pages are added", () => {
    const inner = Array.from({ length: 8 }, (_, index) => page("inner", index + 1));
    const entries = sequenceBookPages([page("cover", 0), ...inner, page("back", 9)]);
    expect(entries).toHaveLength(12);
    expect(kinds(entries)).toEqual([
      "cover",
      "blank",
      ...Array.from({ length: 8 }, () => "inner"),
      "blank",
      "back",
    ]);
  });

  it("does not double-insert blanks for the minimal book", () => {
    const entries = sequenceBookPages([page("cover", 0), page("inner", 1), page("back", 2)]);
    expect(entries.filter((entry) => entry.blank)).toHaveLength(2);
  });
});
