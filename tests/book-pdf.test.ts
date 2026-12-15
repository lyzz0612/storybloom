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
import { buildBookPdf, composeBackPage } from "@/lib/books/book-pdf";
import { getBookTheme } from "@/lib/book-layout";
import type { PublishedBook } from "@/lib/books/book-model";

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

function sampleBook(isbn: string): PublishedBook {
  return {
    id: "b",
    title: "小船",
    style: "watercolor",
    theme: "default",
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

  it("renders the isbn area only when an isbn is present", async () => {
    const theme = getBookTheme("default");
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
});
