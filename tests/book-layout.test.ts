import { describe, expect, it } from "vitest";
import {
  BOOK_IMAGE_RATIOS,
  BOOK_LAYOUT,
  BOOK_LAYOUT_PRESET_SEEDS,
  DEFAULT_BOOK_THEME_ID,
  bookFrameCssVars,
  bookImageSize,
  normalizeBookLayoutSnapshot,
  normalizeBookIsbn,
  normalizeBookSummary,
  resolveBookLayoutSeed,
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

  it("gives the back cover the same full-page image slot as the cover", () => {
    expect(BOOK_IMAGE_RATIOS.back).toEqual(BOOK_IMAGE_RATIOS.cover);
    expect(BOOK_IMAGE_RATIOS.cover).toEqual({
      width: BOOK_LAYOUT.pageWidthMm,
      height: BOOK_LAYOUT.pageHeightMm,
    });
    expect(bookImageSize("back")).toBe(bookImageSize("cover"));
  });
});

describe("book layout preset seeds", () => {
  it("resolves unknown or missing ids to the default preset", () => {
    expect(resolveBookLayoutSeed(undefined).id).toBe(DEFAULT_BOOK_THEME_ID);
    expect(resolveBookLayoutSeed("missing").id).toBe(DEFAULT_BOOK_THEME_ID);
  });

  it("exposes the presets with unique ids", () => {
    expect(new Set(BOOK_LAYOUT_PRESET_SEEDS.map((preset) => preset.id)).size).toBe(BOOK_LAYOUT_PRESET_SEEDS.length);
    expect(BOOK_LAYOUT_PRESET_SEEDS.some((preset) => preset.id === "default")).toBe(true);
  });

  it("writes the five book font sizes as page-width relative CSS variables", () => {
    const vars = bookFrameCssVars(resolveBookLayoutSeed("default"));
    expect(vars["--page-size-body"]).toBe("3.337cqw");
    expect(vars["--page-size-cover-title"]).toBe("8.104cqw");
    expect(vars["--page-size-brand"]).toBe("2.384cqw");
  });

  it("normalizes a stored layout snapshot and rejects malformed ones", () => {
    const valid = {
      paper: "#ffffff", ink: "#3b322c", accent: "#b79b7f", font: "serif",
      sizes: { body: 14, coverTitle: 34, coverSummary: 11, backText: 15, brand: 10 },
      label: { text: "", note: "家庭自制绘本" },
    };
    expect(normalizeBookLayoutSnapshot(valid)).toEqual(valid);
    expect(normalizeBookLayoutSnapshot({ ...valid, paper: "white" })).toBeNull();
    expect(normalizeBookLayoutSnapshot({ ...valid, sizes: { ...valid.sizes, body: 99 } })).toBeNull();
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
