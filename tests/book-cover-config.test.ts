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
  bookPageSnapshot,
  resolveBookPageSnapshot,
  type BookPageSnapshot,
} from "@/lib/book-layout";
import { saveBookLabel } from "@/lib/book-style-presets";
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
  return {
    paper: globalTokens.paper,
    ink: globalTokens.ink,
    accent: globalTokens.accent,
    font: globalTokens.font,
    sizes: { ...globalTokens.sizes },
    label: { ...DEFAULT_BOOK_LABEL },
  };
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

describe("cover/back-cover fallback resolver", () => {
  it("keeps every global value when the draft overrides nothing", () => {
    const base = globalSnapshot();
    expect(resolveBookPageSnapshot(base)).toEqual(base);
    expect(resolveBookPageSnapshot(base, undefined)).toEqual(base);
  });

  it("falls back for empty or invalid fields instead of rendering them blank", () => {
    const base = globalSnapshot();
    const resolved = resolveBookPageSnapshot(base, {
      text: "   ",
      note: "",
      paper: "blue",
      ink: "#112233",
      sizes: { brand: 999, body: 0 },
    });

    expect(resolved.label).toEqual(base.label);
    expect(resolved.paper).toBe(base.paper);
    expect(resolved.ink).toBe("#112233");
    expect(resolved.sizes).toEqual(base.sizes);
  });

  it("merges a partial override with the global values", () => {
    const base = globalSnapshot();
    const resolved = resolveBookPageSnapshot(base, {
      text: "我的书房",
      accent: "#334455",
      sizes: { backText: 18 },
    });

    expect(resolved.label).toEqual({ text: "我的书房", note: base.label.note });
    expect(resolved.accent).toBe("#334455");
    expect(resolved.paper).toBe(base.paper);
    expect(resolved.sizes.backText).toBe(18);
    expect(resolved.sizes.body).toBe(base.sizes.body);
  });
});

describe("per-draft cover and back-cover configuration", () => {
  it("serves the global label and style until this draft overrides them", () => {
    saveBookLabel({ text: "小书房", note: "自印绘本" });
    const draft = createDraft(owner, { title: "小船", innerTexts: ["出发了"] })!;

    const initial = presentDraft(draft);
    expect(initial.cover).toEqual(initial.back);
    expect(initial.cover.label).toEqual({ text: "小书房", note: "自印绘本" });
    expect(initial.cover.paper).toBe(globalTokens.paper);

    const custom = updateDraft(owner, draft.id, {
      coverStyle: { text: "小船专属封面" },
      backStyle: { note: "封底悄悄话", accent: "#123456", sizes: { brand: 12 } },
    })!;
    const view = presentDraft(custom);
    // Customized fields win; everything else keeps the global value.
    expect(view.cover.label).toEqual({ text: "小船专属封面", note: "自印绘本" });
    expect(view.cover.paper).toBe(globalTokens.paper);
    expect(view.back.label).toEqual({ text: "小书房", note: "封底悄悄话" });
    expect(view.back.accent).toBe("#123456");
    expect(view.back.sizes.brand).toBe(12);
    expect(view.back.sizes.body).toBe(globalTokens.sizes.body);

    const cleared = presentDraft(updateDraft(owner, draft.id, { coverStyle: null })!);
    expect(cleared.cover.label).toEqual({ text: "小书房", note: "自印绘本" });
    expect(cleared.back.label.text).toBe("小书房");
  });

  it("rejects an invalid override without touching the stored draft", () => {
    const draft = createDraft(owner, { title: "小船", innerTexts: ["出发了"] })!;
    expect(() => updateDraft(owner, draft.id, { coverStyle: { paper: "red" } }))
      .toThrow(DraftStoreError);
    expect(() => updateDraft(owner, draft.id, { backStyle: { sizes: { body: 99 } } }))
      .toThrow(DraftStoreError);
    expect(presentDraft(createDraft(owner, { title: "x", innerTexts: ["y"] })!).cover)
      .toMatchObject({ label: DEFAULT_BOOK_LABEL });
  });
});

describe("exports carry the cover configuration", () => {
  it("freezes the resolved cover/back style, includes it in book.json and renders the cover image", async () => {
    saveBookLabel({ text: "小书房", note: "自印绘本" });
    const draft = await illustratedDraft();
    updateDraft(owner, draft.id, {
      coverStyle: { text: "小船专属封面", ink: "#101010" },
      backStyle: { note: "封底悄悄话" },
    });
    const book = await publishDraft(owner, draft.id);

    expect(book.layoutStyle.cover?.label.text).toBe("小船专属封面");
    expect(book.layoutStyle.cover?.label.note).toBe("自印绘本");
    expect(book.layoutStyle.back?.label.note).toBe("封底悄悄话");
    expect(book.layoutStyle.back?.label.text).toBe("小书房");
    expect(bookPageSnapshot(book.layoutStyle, "cover")).toBe(book.layoutStyle.cover);

    const archive = await buildBookArchive(owner, book.id);
    const zipManifest = manifestOf(archive.archive);
    expect(zipManifest.coverStyle.label).toEqual({ text: "小船专属封面", note: "自印绘本" });
    expect(zipManifest.backStyle.label.note).toBe("封底悄悄话");

    const pkg = await buildR2BookPackage(owner, book.id);
    const readerManifest = JSON.parse(pkg.bookJson.toString("utf8"));
    expect(readerManifest.coverStyle).toMatchObject({
      ink: "#101010", paper: globalTokens.paper, label: { text: "小船专属封面" },
    });
    expect(readerManifest.backStyle.label.note).toBe("封底悄悄话");
    // The exported cover is the rendered page, not the raw 3x3 illustration.
    const metadata = await sharp(pkg.cover).metadata();
    expect(metadata.format).toBe("webp");
    expect(metadata.width).toBeGreaterThan(1000);
    expect(metadata.height).toBeGreaterThan(metadata.width);
  });

  it("shows a new configuration after re-publishing and re-exporting", async () => {
    const draft = await illustratedDraft();
    const first = await publishDraft(owner, draft.id);
    const firstPackage = await buildR2BookPackage(owner, first.id);
    const firstManifest = JSON.parse(firstPackage.bookJson.toString("utf8"));

    updateDraft(owner, draft.id, { coverStyle: { text: "重导出封面", accent: "#abcdef" } });
    const second = await publishDraft(owner, draft.id);
    const secondPackage = await buildR2BookPackage(owner, second.id);
    const secondManifest = JSON.parse(secondPackage.bookJson.toString("utf8"));

    expect(firstManifest.coverStyle.label.text).toBe(DEFAULT_BOOK_LABEL.text);
    expect(secondManifest.coverStyle.label.text).toBe("重导出封面");
    expect(secondManifest.coverStyle.accent).toBe("#abcdef");
    expect(firstPackage.cover.equals(secondPackage.cover)).toBe(false);
  });

  it("renders the customized cover label in the reader", async () => {
    const draft = await illustratedDraft();
    updateDraft(owner, draft.id, { coverStyle: { text: "读者看到的封面" } });
    const book = await publishDraft(owner, draft.id);
    const cover = bookPageSnapshot(book.layoutStyle, "cover");

    const html = renderToStaticMarkup(createElement(PageFrame, {
      variant: "cover", tokens: cover, label: cover.label, title: "小船", summary: "",
    }));
    expect(html).toContain("读者看到的封面");
    expect(html).not.toContain(DEFAULT_BOOK_LABEL.text);
  });
});

describe("draft cover style panel", () => {
  it("shows the global values as fallbacks and the draft values once customized", () => {
    const html = renderToStaticMarkup(createElement(PageStyle, {
      kind: "back",
      globalTokens,
      globalLabel: { text: "小书房", note: "自印绘本" },
      onChange: () => undefined,
    }));
    expect(html).toContain("封底文字与样式");
    expect(html).toContain("小书房");
    expect(html).toContain("自印绘本");

    const customized = renderToStaticMarkup(createElement(PageStyle, {
      kind: "cover",
      globalTokens,
      globalLabel: { text: "小书房", note: "自印绘本" },
      value: { text: "封面专属", sizes: { brand: 12 } },
      onChange: () => undefined,
    }));
    expect(customized).toContain("封面专属");
    expect(customized).toContain("恢复全局封面配置");
  });
});
