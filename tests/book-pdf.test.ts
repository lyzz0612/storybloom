import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDatabase } from "@/lib/db/sqlite";
import { createDraft, updateDraft } from "@/lib/drafts/draft-store";
import { currentRevision } from "@/lib/drafts/draft-model";
import { publishDraft } from "@/lib/books/book-publish-store";
import { getBook } from "@/lib/books/book-store";
import { bookPdfLabelLayout, buildBookPdf, composeBackPage, composeCover, composeInnerPage } from "@/lib/books/book-pdf";
import {
  BOOK_LAYOUT_PRESET_SEEDS,
  bookPageSnapshot,
  bookStyleTokens,
  type BookLayoutSnapshot,
} from "@/lib/book-layout";
import { saveBookLabel, updateLayoutPreset } from "@/lib/book-style-presets";
import type { PublishedBook, PublishedBookPage } from "@/lib/books/book-model";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "storybloom-pdf-"));
  vi.stubEnv("STORYBLOOM_DATA_DIR", root);
  vi.stubEnv("STORYBLOOM_DB_PATH", path.join(root, "test.sqlite"));
  vi.stubEnv("STORYBLOOM_MEDIA_DIR", path.join(root, "media"));
});

afterEach(async () => {
  closeDatabase();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

async function illustratedDraft() {
  const draft = createDraft("alice", {
    title: "小船",
    innerTexts: ["出发了", "到家了"],
    theme: "warm",
    summary: "一段简介",
    isbn: "978-0-000",
  })!;
  const png = await sharp({ create: { width: 6, height: 6, channels: 3, background: "blue" } }).png().toBuffer();
  const pages = currentRevision(draft).pages.map((page) => ({
    ...page,
    imageStatus: "complete" as const,
    imageUrl: `data:image/png;base64,${png.toString("base64")}`,
  }));
  return updateDraft("alice", draft.id, { pages })!;
}

function snapshot(overrides: Partial<BookLayoutSnapshot> = {}): BookLayoutSnapshot {
  const seed = BOOK_LAYOUT_PRESET_SEEDS[0];
  return { ...bookStyleTokens(seed), label: { text: "StoryBloom", note: "家庭自制绘本" }, ...overrides };
}

function sampleBook(isbn: string, layoutStyle: BookLayoutSnapshot = snapshot()): PublishedBook {
  return {
    id: "b",
    title: "小船",
    style: "watercolor",
    theme: "default",
    layoutStyle,
    summary: "",
    isbn,
    pageCount: 1,
    pages: [
      { kind: "cover", page: 0, text: "小船" },
      { kind: "inner", page: 1, text: "出发了" },
      { kind: "back", page: 2, text: "完" },
    ],
    characters: [],
    createdAt: "t",
    updatedAt: "t",
  };
}

describe("book PDF export", () => {
  it("exports one A5 page per book page including the two derived blank pages", async () => {
    const draft = await illustratedDraft();
    const book = await publishDraft("alice", draft.id);
    const { pdf } = await buildBookPdf("alice", book.id);
    const parsed = await PDFDocument.load(pdf);
    expect(parsed.getPageCount()).toBe(6); // cover + blank + 2 inner + blank + back
    for (const page of parsed.getPages()) {
      expect(page.getWidth()).toBeCloseTo(419.53, 1);
      expect(page.getHeight()).toBeCloseTo(595.28, 1);
    }
  });

  it("prints the inner-page number in the bottom margin", async () => {
    const theme = snapshot();
    const page: PublishedBookPage = { kind: "inner", page: 1, text: "出发了" };
    const footerInk = async (buffer: Buffer) => {
      const { data, info } = await sharp(buffer)
        .extract({ left: 0, top: 1580, width: 1165, height: 74 })
        .raw()
        .toBuffer({ resolveWithObject: true });
      let dark = 0;
      for (let offset = 0; offset < data.length; offset += info.channels) {
        // The number is drawn at 55% ink over the paper, so it is grey, not black.
        if (data[offset] < 200) dark += 1;
      }
      return dark;
    };
    expect(await footerInk(await composeInnerPage(page, null, theme))).toBe(0);
    expect(await footerInk(await composeInnerPage(page, null, theme, undefined, 12))).toBeGreaterThan(0);
  });

  it("imposes a booklet as A4 landscape sheets with two pages per side", async () => {
    const draft = await illustratedDraft();
    const book = await publishDraft("alice", draft.id);
    // cover + blank + 2 inner + blank + back = 6 pages, padded to 8 = 2 sheets.
    const { pdf } = await buildBookPdf("alice", book.id, { booklet: { duplex: "short" } });
    const parsed = await PDFDocument.load(pdf);
    expect(parsed.getPageCount()).toBe(4);
    for (const page of parsed.getPages()) {
      expect(page.getWidth()).toBeCloseTo(841.89, 1);
      expect(page.getHeight()).toBeCloseTo(595.28, 1);
    }
  });

  it("renders the isbn area only when an isbn is present", async () => {
    const theme = snapshot();
    const back = sampleBook("").pages[2];
    const without = await composeBackPage(sampleBook(""), back, null, theme);
    const withIsbn = await composeBackPage(sampleBook("978-0-000"), back, null, theme);
    const read = async (buffer: Buffer) => {
      const { data, info } = await sharp(buffer).raw().toBuffer({ resolveWithObject: true });
      const boxX = 1165 - 79 - 246;
      const boxY = 1654 - 79 - 132;
      const sample = (x: number, y: number) => data[(y * info.width + x) * info.channels];
      return sample(boxX + 20, boxY + 40);
    };
    expect(await read(without)).toBeGreaterThan(240);
    expect(await read(withIsbn)).toBeLessThan(120);
  });

  it("fills the whole page with the cover and back-cover art", async () => {
    // A landscape illustration only reaches the page edges under `cover`
    // semantics: `contain` would letterbox it and the old back cover would draw
    // an inset square over the paper.
    const art = await sharp({
      create: { width: 400, height: 200, channels: 3, background: "#ff0000" },
    }).png().toBuffer();
    const theme = snapshot();
    const book = sampleBook("");
    const pages = {
      cover: await composeCover(book, book.pages[0], art, bookPageSnapshot(theme, "cover")),
      back: await composeBackPage(book, book.pages[2], art, bookPageSnapshot(theme, "back")),
    };

    for (const [kind, buffer] of Object.entries(pages)) {
      const { data, info } = await sharp(buffer).raw().toBuffer({ resolveWithObject: true });
      expect(info.width, kind).toBe(1165);
      expect(info.height, kind).toBe(1654);
      for (const [x, y] of [[0, 0], [info.width - 1, 0]] as const) {
        const offset = (y * info.width + x) * info.channels;
        const [r, g, b] = [data[offset], data[offset + 1], data[offset + 2]];
        expect(r, `${kind} (${x},${y})`).toBeGreaterThan(200);
        expect(g, `${kind} (${x},${y})`).toBeLessThan(60);
        expect(b, `${kind} (${x},${y})`).toBeLessThan(60);
      }
    }
  });

  it("derives label text and font sizes from the snapshot and hides empty labels", () => {
    const custom = bookPdfLabelLayout(snapshot({
      sizes: { body: 14, coverTitle: 34, coverSummary: 11, backText: 15, brand: 16 },
      label: { text: "我的书房", note: "" },
    }));
    expect(custom.text).toBe("我的书房");
    expect(custom.note).toBe("");
    expect(custom.brandSize).toBe(Math.round((200 / 72) * 16));
    expect(custom.noteSize).toBe(Math.round((200 / 72) * Math.max(6, 16 * 0.9)));

    const hidden = bookPdfLabelLayout(snapshot({ label: { text: "", note: "" } }));
    expect(hidden.text).toBe("");
    expect(hidden.note).toBe("");
  });

  it("uses the snapshot label for PDF metadata and falls back to StoryBloom when empty", async () => {
    const draft = await illustratedDraft();
    const book = await publishDraft("alice", draft.id);
    saveBookLabel({ text: "我的书房", note: "" });
    const second = await publishDraft("alice", (await illustratedDraft()).id);
    const customPdf = await PDFDocument.load((await buildBookPdf("alice", second.id)).pdf, { updateMetadata: false });
    expect(customPdf.getAuthor()).toBe("我的书房");
    expect(customPdf.getCreator()).toBe("StoryBloom");
    expect(customPdf.getProducer()).toBe("StoryBloom");

    saveBookLabel({ text: "", note: "" });
    const blank = await publishDraft("alice", (await illustratedDraft()).id);
    const blankPdf = await PDFDocument.load((await buildBookPdf("alice", blank.id)).pdf, { updateMetadata: false });
    expect(blankPdf.getAuthor()).toBe("StoryBloom");
    // The first book still keeps the snapshot it was published with.
    const firstPdf = await PDFDocument.load((await buildBookPdf("alice", book.id)).pdf, { updateMetadata: false });
    expect(firstPdf.getAuthor()).toBe("StoryBloom");
  });

  it("keeps a published book's style snapshot after preset and label edits", async () => {
    const draft = await illustratedDraft();
    const book = await publishDraft("alice", draft.id);
    saveBookLabel({ text: "", note: "" });
    updateLayoutPreset({
      id: "warm", name: "改过的暖纸", paper: "#000000", ink: "#000000", accent: "#000000", font: "sans",
      sizes: { body: 20, coverTitle: 40, coverSummary: 14, backText: 20, brand: 12 },
    });
    const reloaded = getBook("alice", book.id)!;
    expect(reloaded.layoutStyle).toMatchObject({
      paper: "#faf7ef",
      font: "serif",
      sizes: { body: 14, coverTitle: 34, coverSummary: 11, backText: 15, brand: 10 },
      label: { text: "StoryBloom", note: "家庭自制绘本" },
    });
    const parsed = await PDFDocument.load((await buildBookPdf("alice", book.id)).pdf);
    expect(parsed.getAuthor()).toBe("StoryBloom");
  });
});
