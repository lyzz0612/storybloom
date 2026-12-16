import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDatabase, getDatabase } from "@/lib/db/sqlite";
import { buildBookArchive } from "@/lib/books/book-export";
import { getBook, publishBook } from "@/lib/books/book-store";
import { buildBookR2Prefix, publishBookToR2 } from "@/lib/books/book-r2-publish";
import {
  R2DeleteError,
  R2UploadError,
  type R2KeyDeleter,
  type R2PrefixLister,
  type R2Sender,
} from "@/lib/storage/r2-upload";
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

async function createBook(options: { title?: string; withCover?: boolean } = {}) {
  const png = await sharp({
    create: { width: 3, height: 3, channels: 3, background: "blue" },
  }).png().toBuffer();
  const imageUrl = `data:image/png;base64,${png.toString("base64")}`;
  const withCover = options.withCover ?? true;
  return publishBook("owner-a", {
    title: options.title ?? "小船",
    style: "watercolor",
    pages: [
      { kind: "cover", page: 0, text: "封面", ...(withCover ? { imageUrl } : {}) },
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

/** In-memory stand-in for the bucket so deletes can be observed end to end. */
function memoryStore(seed: string[] = []) {
  const objects = new Map<string, Uint8Array>(
    seed.map((key) => [key, Buffer.from(key)]),
  );
  const puts: string[] = [];
  const listed: string[] = [];
  const deleted: string[] = [];
  const sender: R2Sender = async ({ key, body }) => {
    puts.push(key);
    objects.set(key, body);
  };
  const lister: R2PrefixLister = async ({ prefix }) => {
    listed.push(prefix);
    return [...objects.keys()].filter((key) => key.startsWith(prefix));
  };
  const deleter: R2KeyDeleter = async ({ keys }) => {
    deleted.push(...keys);
    for (const key of keys) objects.delete(key);
  };
  return { objects, puts, listed, deleted, sender, lister, deleter };
}

describe("R2 publication", () => {
  it("uploads cover, every inner image and book.json into a story-named folder, without the reader index", async () => {
    const book = await createBook();
    const store = memoryStore();

    const result = await publishBookToR2("owner-a", book.id, {
      config,
      sender: store.sender,
      lister: store.lister,
      deleter: store.deleter,
    });

    const folder = `${book.id.replace(/-/g, "").slice(0, 8)}`;
    expect(result.prefix).toMatch(/^picture-book\/books\/pictures\/小船-[0-9a-z]{8}\/$/);
    expect(result.prefix).toBe(`picture-book/books/pictures/小船-${folder}/`);
    expect(result.keys).toEqual([
      `${result.prefix}cover.webp`,
      `${result.prefix}page-01.webp`,
      `${result.prefix}book.json`,
    ]);
    expect(store.puts).toEqual(result.keys);
    expect(store.puts.some((key) => key.endsWith(".zip"))).toBe(false);
    expect(store.puts.some((key) => key.endsWith("back.webp"))).toBe(false);
    expect(store.puts.some((key) => key.endsWith("index.json"))).toBe(false);

    const manifest = JSON.parse(Buffer.from(store.objects.get(`${result.prefix}book.json`)!).toString("utf8"));
    expect(manifest).toMatchObject({ id: book.id, title: "小船", format: "images", cover: "cover.webp" });
    // Page images stay sibling file names, never key paths.
    expect(manifest.pages.map((page: { image: string | null }) => page.image)).toEqual(["page-01.webp"]);
  });

  it("stops before book.json when a preceding upload fails", async () => {
    const book = await createBook();
    const store = memoryStore();
    const calls: string[] = [];
    const sender: R2Sender = async (input) => {
      calls.push(input.key);
      if (input.key.endsWith("page-01.webp")) throw new Error("network unavailable");
    };

    await expect(
      publishBookToR2("owner-a", book.id, {
        config,
        sender,
        lister: store.lister,
        deleter: store.deleter,
      }),
    ).rejects.toBeInstanceOf(R2UploadError);
    expect(calls.map((key) => key.split("/").pop())).toEqual(["cover.webp", "page-01.webp"]);
    expect(calls.some((key) => key.endsWith("book.json"))).toBe(false);
    expect(getBook("owner-a", book.id)).toEqual(book);
    expect((await buildBookArchive("owner-a", book.id)).entries).toContain("book.json");
  });

  it("deletes this book's previous objects first, leaving orphan pages and other books alone", async () => {
    const book = await createBook();
    const prefix = buildBookR2Prefix(config, book);
    const store = memoryStore([
      // A longer earlier export of the same book: page 09 no longer exists.
      `${prefix}cover.webp`,
      `${prefix}page-09.webp`,
      `${prefix}book.json`,
      // Another book and the reader index must survive.
      "picture-book/books/pictures/别的书-11223344/book.json",
      "picture-book/books/pictures/别的书-11223344/page-01.webp",
      "picture-book/books/index.json",
    ]);

    const result = await publishBookToR2("owner-a", book.id, {
      config,
      sender: store.sender,
      lister: store.lister,
      deleter: store.deleter,
    });

    expect(store.deleted.sort()).toEqual(
      [`${prefix}book.json`, `${prefix}cover.webp`, `${prefix}page-09.webp`].sort(),
    );
    expect(result.deletedKeys.sort()).toEqual(store.deleted.sort());
    expect(store.objects.has(`${prefix}page-09.webp`)).toBe(false);
    expect([...store.objects.keys()].filter((key) => key.startsWith("picture-book/books/pictures/别的书-11223344/"))).toHaveLength(2);
    expect(store.objects.has("picture-book/books/index.json")).toBe(true);
    expect([...store.objects.keys()].filter((key) => key.startsWith(prefix)).sort()).toEqual([...result.keys].sort());
  });

  it("purges the uuid folder of the pre-slug layout", async () => {
    const book = await createBook();
    const store = memoryStore([
      `picture-book/books/pictures/${book.id}/book.json`,
      `picture-book/books/pictures/${book.id}/page-01.webp`,
    ]);

    await publishBookToR2("owner-a", book.id, {
      config,
      sender: store.sender,
      lister: store.lister,
      deleter: store.deleter,
    });

    expect(store.deleted).toEqual([
      `picture-book/books/pictures/${book.id}/book.json`,
      `picture-book/books/pictures/${book.id}/page-01.webp`,
    ]);
    expect([...store.objects.keys()].some((key) => key.includes(book.id))).toBe(false);
  });

  it("purges the folder of the previous title after a rename", async () => {
    const book = await createBook();
    const store = memoryStore();
    const options = {
      config,
      sender: store.sender,
      lister: store.lister,
      deleter: store.deleter,
    };
    const first = await publishBookToR2("owner-a", book.id, options);

    getDatabase().prepare("UPDATE books SET title = ? WHERE id = ?").run("大船", book.id);
    const second = await publishBookToR2("owner-a", book.id, options);

    expect(first.prefix).not.toBe(second.prefix);
    expect(second.prefix).toContain("大船-");
    expect(store.deleted.sort()).toEqual([...first.keys].sort());
    expect([...store.objects.keys()].some((key) => key.startsWith(first.prefix))).toBe(false);
    expect([...store.objects.keys()].filter((key) => key.startsWith(second.prefix)).sort()).toEqual([...second.keys].sort());
  });

  it("deletes nothing when the book cannot be packaged", async () => {
    const book = await createBook({ withCover: false });
    const prefix = buildBookR2Prefix(config, { id: book.id, title: "小船" });
    const store = memoryStore([`${prefix}book.json`, `${prefix}cover.webp`]);

    await expect(
      publishBookToR2("owner-a", book.id, {
        config,
        sender: store.sender,
        lister: store.lister,
        deleter: store.deleter,
      }),
    ).rejects.toMatchObject({ code: "BOOK_INCOMPLETE" });
    expect(store.deleted).toEqual([]);
    expect(store.puts).toEqual([]);
    expect([...store.objects.keys()].sort()).toEqual([`${prefix}book.json`, `${prefix}cover.webp`].sort());
  });

  it("reports a failed purge instead of uploading into a half-empty folder", async () => {
    const book = await createBook();
    const store = memoryStore();
    const lister: R2PrefixLister = async () => {
      throw new Error("access denied");
    };

    await expect(
      publishBookToR2("owner-a", book.id, {
        config,
        sender: store.sender,
        lister,
        deleter: store.deleter,
      }),
    ).rejects.toBeInstanceOf(R2DeleteError);
    expect(store.puts).toEqual([]);
  });

  it("is idempotent and keeps the same keys on a repeat publish", async () => {
    const book = await createBook();
    const store = memoryStore();
    const options = {
      config,
      sender: store.sender,
      lister: store.lister,
      deleter: store.deleter,
    };

    const first = await publishBookToR2("owner-a", book.id, options);
    const second = await publishBookToR2("owner-a", book.id, options);
    expect(second.keys).toEqual(first.keys);
    expect(second.deletedKeys.sort()).toEqual([...first.keys].sort());
    expect(store.puts).toEqual([...first.keys, ...first.keys]);
  });

  it("uses the bucket root when the configured directory is empty", async () => {
    const book = await createBook();
    const store = memoryStore();

    const result = await publishBookToR2("owner-a", book.id, {
      config: { ...config, directory: "" },
      sender: store.sender,
      lister: store.lister,
      deleter: store.deleter,
    });
    expect(result.keys[0]).toMatch(/^pictures\/小船-[0-9a-z]{8}\/cover\.webp$/);
    expect(result.keys[2]).toBe(`${result.prefix}book.json`);
  });
});
