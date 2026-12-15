import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDatabase } from "@/lib/db/sqlite";
import { buildBookArchive } from "@/lib/books/book-export";
import { getBook, publishBook } from "@/lib/books/book-store";
import { publishBookToR2 } from "@/lib/books/book-r2-publish";
import { R2UploadError, type R2Sender } from "@/lib/storage/r2-upload";
import type { R2Config } from "@/lib/storage/r2-config";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "storybloom-r2-upload-"));
  vi.stubEnv("STORYBLOOM_DATA_DIR", root);
  vi.stubEnv("STORYBLOOM_DB_PATH", path.join(root, "db", "test.sqlite"));
  vi.stubEnv("STORYBLOOM_MEDIA_DIR", path.join(root, "media"));
});

afterEach(async () => {
  closeDatabase();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

async function createBook() {
  const png = await sharp({
    create: { width: 3, height: 3, channels: 3, background: "blue" },
  }).png().toBuffer();
  const imageUrl = `data:image/png;base64,${png.toString("base64")}`;
  return publishBook("owner-a", {
    title: "小船",
    style: "watercolor",
    pages: [
      { kind: "cover", page: 0, text: "封面", imageUrl },
      { kind: "inner", page: 1, text: "出发了", imageUrl },
      { kind: "back", page: 2, text: "封底", imageUrl },
    ],
    characters: [],
  });
}

const config: R2Config = {
  endpoint: "https://account.r2.cloudflarestorage.com",
  bucket: "picture-book",
  accessKeyId: "access-key-id",
  secretAccessKey: "secret-access-key",
  directory: "picture-book/books",
};

describe("R2 publication", () => {
  it("uploads cover, every inner image and book.json under pictures/ in order, without the reader index", async () => {
    const book = await createBook();
    const calls: Array<{ bucket: string; key: string; body: Uint8Array; contentType: string }> = [];
    const sender: R2Sender = async (input) => {
      calls.push(input);
    };

    const result = await publishBookToR2("owner-a", book.id, { config, sender });
    expect(result.keys).toEqual([
      `picture-book/books/pictures/${book.id}/cover.webp`,
      `picture-book/books/pictures/${book.id}/page-01.webp`,
      `picture-book/books/pictures/${book.id}/book.json`,
    ]);
    expect(calls.map((call) => call.key)).toEqual(result.keys);
    expect(calls.map((call) => call.contentType)).toEqual([
      "image/webp",
      "image/webp",
      "application/json; charset=utf-8",
    ]);
    expect(calls.every((call) => call.bucket === "picture-book")).toBe(true);
    expect(calls.some((call) => call.key.endsWith(".zip"))).toBe(false);
    expect(calls.some((call) => call.key.endsWith("back.webp"))).toBe(false);
    expect(calls.some((call) => call.key.endsWith("index.json"))).toBe(false);

    const bookJson = calls.at(-1)!;
    const manifest = JSON.parse(Buffer.from(bookJson.body).toString("utf8"));
    expect(manifest.format).toBe("images");
    expect(manifest.pages.map((page: { image: string | null }) => page.image)).toEqual(["page-01.webp"]);
  });

  it("stops before book.json when a preceding upload fails", async () => {
    const book = await createBook();
    const calls: string[] = [];
    const sender: R2Sender = async (input) => {
      calls.push(input.key);
      if (input.key.endsWith("page-01.webp")) throw new Error("network unavailable");
    };

    await expect(publishBookToR2("owner-a", book.id, { config, sender })).rejects.toBeInstanceOf(R2UploadError);
    expect(calls).toEqual([
      `picture-book/books/pictures/${book.id}/cover.webp`,
      `picture-book/books/pictures/${book.id}/page-01.webp`,
    ]);
    expect(calls.some((key) => key.endsWith("book.json"))).toBe(false);
    expect(getBook("owner-a", book.id)).toEqual(book);
    expect((await buildBookArchive("owner-a", book.id)).entries).toContain("book.json");
  });

  it("is idempotent and overwrites the same keys on a repeat publish", async () => {
    const book = await createBook();
    const calls: string[] = [];
    const sender: R2Sender = async (input) => {
      calls.push(input.key);
    };

    const first = await publishBookToR2("owner-a", book.id, { config, sender });
    const second = await publishBookToR2("owner-a", book.id, { config, sender });
    expect(second.keys).toEqual(first.keys);
    expect(calls).toEqual([...first.keys, ...first.keys]);
  });

  it("uses the bucket root when the configured directory is empty", async () => {
    const book = await createBook();
    const calls: string[] = [];
    const sender: R2Sender = async (input) => {
      calls.push(input.key);
    };

    await publishBookToR2("owner-a", book.id, {
      config: { ...config, directory: "" },
      sender,
    });
    expect(calls[0]).toBe(`pictures/${book.id}/cover.webp`);
    expect(calls[2]).toBe(`pictures/${book.id}/book.json`);
  });
});
