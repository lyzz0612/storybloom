import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PageFrame from "@/components/book/PageFrame";
import PageStyle from "@/features/draft/workspace/PageStyle";
import { closeDatabase } from "@/lib/db/sqlite";
import {
  BOOK_LAYOUT_PRESET_SEEDS,
  DEFAULT_BOOK_LABEL,
  bookPageBaseElements,
  bookPageSnapshot,
  bookStyleTokens,
  resolveBookPageSnapshot,
  type BookPageSnapshot,
} from "@/lib/book-layout";
import { composeCover } from "@/lib/books/book-pdf";
import { getBookPageElementDefaults, saveBookLabel, saveBookPageElementDefaults } from "@/lib/book-style-presets";
import { buildBookArchive, buildR2BookPackage } from "@/lib/books/book-export";
import { publishDraft } from "@/lib/books/book-publish-store";
import { createDraft, updateDraft, DraftStoreError } from "@/lib/drafts/draft-store";
import { presentDraft } from "@/lib/drafts/draft-present";
import { currentRevision } from "@/lib/drafts/draft-model";
import { readZip } from "./zip-reader";

vi.mock("next/image", () => ({
  default: (props: { src?: string; alt?: string }) =>
    createElement("img", { src: props.src, alt: props.alt }),
}));

let root: string;
const owner = "cover-owner";

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "storybloom-cover-config-"));
  vi.stubEnv("STORYBLOOM_DATA_DIR", root);
  vi.stubEnv("STORYBLOOM_DB_PATH", path.join(root, "db", "test.sqlite"));
  vi.stubEnv("STORYBLOOM_MEDIA_DIR", path.join(root, "media"));
});

afterEach(async () => {
  closeDatabase();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

const globalTokens = BOOK_LAYOUT_PRESET_SEEDS[0];

function globalSnapshot(): BookPageSnapshot {
  return { ...bookStyleTokens(globalTokens), label: { ...DEFAULT_BOOK_LABEL } };
}

async function illustratedDraft() {
  const draft = createDraft(owner, { title: "小船", innerTexts: ["出发了"] })!;
  const png = await sharp({ create: { width: 3, height: 3, channels: 3, background: "red" } })
    .png().toBuffer();
  const pages = currentRevision(draft).pages.map((page) => ({
    ...page,
    imageStatus: "complete" as const,
    imageUrl: `data:image/png;base64,${png.toString("base64")}`,
  }));
  return updateDraft(owner, draft.id, { pages })!;
}

function manifestOf(archive: Buffer) {
  const entries = readZip(archive);
  const entry = entries.find((item) => item.name === "book.json");
  expect(entry).toBeTruthy();
  return JSON.parse(entry!.data.toString("utf8"));
}

describe("per-element fallback resolver", () => {
  it("materialises every element from the page tokens when nothing is customized", () => {
    const resolved = resolveBookPageSnapshot(globalSnapshot());
    expect(resolved.elements).toEqual(bookPageBaseElements(bookStyleTokens(globalTokens)));
    expect(resolved.elements.coverTitle.size).toBe(globalTokens.sizes.coverTitle);
    expect(resolved.elements.coverLabel.size).toBe(globalTokens.sizes.brand);
    expect(resolved.elements.backText.color).toBe(globalTokens.ink);
    expect(resolved.label).toEqual(DEFAULT_BOOK_LABEL);
  });

  it("drops empty and out-of-range element fields so they fall back", () => {
    const resolved = resolveBookPageSnapshot(globalSnapshot(), {
      elements: {
        coverTitle: { text: "   ", size: 999, color: "red", x: 120, y: 30 },
        unknownElement: { size: 20 },
      },
    });
    const title = resolved.elements.coverTitle;
    expect(title.size).toBe(globalTokens.sizes.coverTitle);
    expect(title.color).toBe("#fff6e6");
    expect(title.x).toBe(50);
    expect(title.y).toBe(30);
    expect(title.text).toBeUndefined();
  });

  it("applies admin defaults first and the draft override on top, element by element", () => {
    const resolved = resolveBookPageSnapshot(
      globalSnapshot(),
      { elements: { coverLabel: { x: 40 } } },
      { coverLabel: { color: "#101010", x: 24 }, backNote: { size: 12 } },
    );
    expect(resolved.elements.coverLabel.color).toBe("#101010");
    expect(resolved.elements.coverLabel.x).toBe(40);
    expect(resolved.elements.backNote.size).toBe(12);
    expect(resolved.elements.coverTitle.color).toBe("#fff6e6");
  });
});

describe("per-draft cover and back-cover configuration", () => {
  it("serves the admin element defaults until this draft overrides a field", () => {
    saveBookPageElementDefaults({
      cover: { coverLabel: { text: "小书房", color: "#101010", x: 20, y: 30 } },
      back: { backNote: { size: 12, x: 12 } },
    });
    expect(getBookPageElementDefaults().cover.coverLabel?.text).toBe("小书房");

    const draft = createDraft(owner, { title: "小船", innerTexts: ["出发了"] })!;
    const initial = presentDraft(draft);
    expect(initial.cover.elements.coverLabel).toMatchObject({
      text: "小书房", color: "#101010", x: 20, y: 30, size: globalTokens.sizes.brand,
    });
    // The other cover elements keep their own defaults: nothing is shared.
    expect(initial.cover.elements.coverTitle.size).toBe(globalTokens.sizes.coverTitle);
    expect(initial.cover.elements.coverTitle.x).toBe(50);

    const custom = updateDraft(owner, draft.id, {
      coverStyle: { elements: { coverTitle: { text: "画舫", size: 40, x: 30, y: 25, color: "#ffffff" } } },
      backStyle: { elements: { backNote: { text: "封底悄悄话" } } },
    })!;
    const view = presentDraft(custom);
    expect(view.cover.elements.coverTitle).toMatchObject({
      text: "画舫", size: 40, x: 30, y: 25, color: "#ffffff",
    });
    // Untouched fields still fall back to the admin defaults.
    expect(view.cover.elements.coverLabel.text).toBe("小书房");
    expect(view.back.elements.backNote.text).toBe("封底悄悄话");
    expect(view.back.elements.backNote.size).toBe(12);

    const cleared = presentDraft(updateDraft(owner, draft.id, { coverStyle: null })!);
    expect(cleared.cover.elements.coverTitle.text).toBeUndefined();
    expect(cleared.cover.elements.coverLabel.text).toBe("小书房");
  });

  it("rejects invalid element overrides without touching the stored draft", () => {
    const draft = createDraft(owner, { title: "小船", innerTexts: ["出发了"] })!;
    expect(() => updateDraft(owner, draft.id, { coverStyle: { elements: { coverTitle: { x: 120 } } } }))
      .toThrow(DraftStoreError);
    expect(() => updateDraft(owner, draft.id, { backStyle: { elements: { backText: { size: 999 } } } }))
      .toThrow(DraftStoreError);
    expect(() => updateDraft(owner, draft.id, { coverStyle: { elements: { nope: { x: 20 } } } as never }))
      .toThrow(DraftStoreError);
    expect(presentDraft(draft).cover.elements.coverTitle.x).toBe(50);
  });
});

describe("exports carry the element configuration", () => {
  it("freezes the resolved elements, writes them to book.json and renders the cover", async () => {
    saveBookLabel({ text: "小书房", note: "自印绘本" });
    saveBookPageElementDefaults({
      cover: { coverTitle: { x: 22, y: 30, color: "#ffcc00", size: 38 } },
      back: { backText: { y: 60 } },
    });
    const draft = await illustratedDraft();
    updateDraft(owner, draft.id, {
      coverStyle: { elements: { coverLabel: { text: "小船专属封面" } } },
      backStyle: { elements: { backNote: { text: "封底悄悄话" } } },
    });
    const book = await publishDraft(owner, draft.id);

    expect(book.layoutStyle.cover?.elements?.coverTitle).toMatchObject({
      x: 22, y: 30, color: "#ffcc00", size: 38,
    });
    expect(book.layoutStyle.cover?.elements?.coverLabel.text).toBe("小船专属封面");
    expect(book.layoutStyle.back?.elements?.backText.y).toBe(60);
    expect(book.layoutStyle.back?.elements?.backNote.text).toBe("封底悄悄话");
    expect(bookPageSnapshot(book.layoutStyle, "cover")).toBe(book.layoutStyle.cover);

    const archive = await buildBookArchive(owner, book.id);
    const zipManifest = manifestOf(archive.archive);
    expect(zipManifest.coverStyle.elements.coverTitle).toMatchObject({ x: 22, y: 30, color: "#ffcc00" });
    expect(zipManifest.coverStyle.elements.coverLabel.text).toBe("小船专属封面");
    expect(zipManifest.backStyle.elements.backNote.text).toBe("封底悄悄话");

    const pkg = await buildR2BookPackage(owner, book.id);
    const readerManifest = JSON.parse(pkg.bookJson.toString("utf8"));
    expect(readerManifest.coverStyle.elements.coverTitle).toMatchObject({ x: 22, y: 30 });
    expect(readerManifest.backStyle.elements.backText.y).toBe(60);
    // The exported cover is the rendered page, not the raw 3x3 illustration.
    const metadata = await sharp(pkg.cover).metadata();
    expect(metadata.format).toBe("webp");
    expect(metadata.width).toBeGreaterThan(1000);
    expect(metadata.height).toBeGreaterThan(metadata.width);
  });

  it("draws the exported cover at the saved position", async () => {
    const draft = await illustratedDraft();
    updateDraft(owner, draft.id, { coverStyle: { elements: { coverTitle: { x: 20, y: 30 } } } });
    const book = await publishDraft(owner, draft.id);
    const snapshot = bookPageSnapshot(book.layoutStyle, "cover");
    expect(snapshot.elements?.coverTitle).toMatchObject({ x: 20, y: 30 });

    const moved = await composeCover(book, book.pages[0], null, snapshot);
    const centered = await composeCover(book, book.pages[0], null, {
      ...snapshot,
      elements: {
        ...snapshot.elements!,
        coverTitle: { ...snapshot.elements!.coverTitle, x: 50 },
      },
    });
    // Same text, different x → the PDF/cover renderer honours the coordinates.
    expect(moved.equals(centered)).toBe(false);
  });

  it("shows a new element configuration after re-publishing and re-exporting", async () => {
    const draft = await illustratedDraft();
    const first = await publishDraft(owner, draft.id);
    const firstPackage = await buildR2BookPackage(owner, first.id);
    const firstManifest = JSON.parse(firstPackage.bookJson.toString("utf8"));

    updateDraft(owner, draft.id, {
      coverStyle: { elements: { coverTitle: { text: "重导出封面", x: 35 } } },
    });
    const second = await publishDraft(owner, draft.id);
    const secondPackage = await buildR2BookPackage(owner, second.id);
    const secondManifest = JSON.parse(secondPackage.bookJson.toString("utf8"));

    expect(firstManifest.coverStyle.elements.coverTitle.text).toBeUndefined();
    expect(secondManifest.coverStyle.elements.coverTitle).toMatchObject({ text: "重导出封面", x: 35 });
    expect(firstPackage.cover.equals(secondPackage.cover)).toBe(false);
  });

  it("renders the customized label and position in the reader", async () => {
    const draft = await illustratedDraft();
    updateDraft(owner, draft.id, {
      coverStyle: {
        elements: {
          coverLabel: { text: "读者看到的封面" },
          coverTitle: { x: 20, y: 30 },
        },
      },
    });
    const book = await publishDraft(owner, draft.id);
    const cover = bookPageSnapshot(book.layoutStyle, "cover");

    const html = renderToStaticMarkup(createElement(PageFrame, {
      variant: "cover", tokens: cover, elements: cover.elements, label: cover.label, title: "小船", summary: "",
    }));
    expect(html).toContain("读者看到的封面");
    expect(html).not.toContain(DEFAULT_BOOK_LABEL.text);
    // The percentages are the same numbers the PDF export draws with.
    expect(html).toContain("left:20%");
    expect(html).toContain("top:30%");
  });
});

describe("draft cover style panel", () => {
  const resolved = resolveBookPageSnapshot({
    ...bookStyleTokens(globalTokens),
    label: { text: "小书房", note: "自印绘本" },
  });

  it("offers a dropdown per page and position sliders for the picked element", () => {
    const html = renderToStaticMarkup(createElement(PageStyle, {
      kind: "back", resolved, onChange: () => undefined,
    }));
    expect(html).toContain("封底文字与样式");
    expect(html).toContain("选择文字元素");
    // The three back-cover elements are listed independently.
    expect(html).toContain("封底正文");
    expect(html).toContain("封底主标签");
    expect(html).toContain("封底副标签");
    expect(html).toContain("纸色");
    expect(html).toContain("左右");
    expect(html).toContain("上下");
    expect(html).toContain('type="range"');
  });

  it("shows the customized element values and the reset entry", () => {
    const customized = renderToStaticMarkup(createElement(PageStyle, {
      kind: "cover",
      resolved,
      value: { elements: { coverTitle: { text: "封面专属", size: 42, x: 20, y: 30 } } },
      onChange: () => undefined,
    }));
    expect(customized).toContain("封面专属");
    expect(customized).toContain("封面主标签");
    expect(customized).toContain("恢复全局封面配置");
  });
});
