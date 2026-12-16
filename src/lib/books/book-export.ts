import "server-only";

import {
  buildBookArchiveFileName,
  buildBookCharactersJson,
  type PublishedBook,
} from "@/lib/books/book-model";
import { buildBookManifest } from "@/lib/books/book-manifest";
import { composeExportedPageImages } from "@/lib/books/book-page-image";
import { getBook } from "@/lib/books/book-store";
import { createZip } from "@/lib/books/zip";
import { listMediaObjects, readMediaObject } from "@/lib/media/media-store";

/**
 * Published books have two export shapes:
 * - the manual ZIP contains every JSON file and image;
 * - the R2 reader package keeps inner book.json, a standalone cover and one
 *   object per inner page image. The reader index is owned by the other
 *   repository and is never written here.
 */

const BOOK_BUCKET = "books";
const BOOK_IMAGE_PATTERN = /^(?:cover\.webp|page-\d{2}\.webp|back\.webp)$/;

export class BookExportError extends Error {
  constructor(
    readonly code: "BOOK_NOT_FOUND" | "BOOK_INCOMPLETE",
    message: string,
  ) {
    super(message);
    this.name = "BookExportError";
  }
}

async function readBookImages(userId: string, bookId: string) {
  const directory = `${userId}/${bookId}`;
  const objects = await listMediaObjects(BOOK_BUCKET, directory);
  const names = objects
    .map((object) => object.path.slice(directory.length + 1))
    .filter((name) => !name.includes("/") && BOOK_IMAGE_PATTERN.test(name));
  const images = new Map<string, Buffer>();
  for (const name of names) {
    const object = await readMediaObject(BOOK_BUCKET, `${directory}/${name}`);
    if (object) images.set(name, object.data);
  }
  return images;
}

function serializeBookManifest(book: PublishedBook, images: Map<string, Buffer>, scope: "reader" | "complete") {
  return Buffer.from(
    `${JSON.stringify(buildBookManifest(book, new Set(images.keys()), scope), null, 2)}\n`,
    "utf8",
  );
}

export async function buildBookArchive(
  userId: string,
  bookId: string,
): Promise<{ book: PublishedBook; fileName: string; archive: Buffer; entries: string[] }> {
  const book = getBook(userId, bookId);
  if (!book) {
    throw new BookExportError("BOOK_NOT_FOUND", "没有找到这本绘本。");
  }

  const images = await composeExportedPageImages(book, await readBookImages(userId, bookId));
  const manifest = buildBookManifest(book, new Set(images.keys()), "complete");
  const entries: Array<{ name: string; data: Uint8Array }> = [];
  for (const page of manifest.pages) {
    if (page.image) {
      const image = images.get(page.image);
      if (image) entries.push({ name: page.image, data: image });
    }
  }
  entries.push({ name: "book.json", data: serializeBookManifest(book, images, "complete") });
  entries.push({
    name: "characters.json",
    data: Buffer.from(buildBookCharactersJson(book.characters), "utf8"),
  });

  return {
    book,
    fileName: buildBookArchiveFileName(book),
    archive: createZip(entries),
    entries: entries.map((entry) => entry.name),
  };
}

export async function buildR2BookPackage(
  userId: string,
  bookId: string,
): Promise<{
  book: PublishedBook;
  cover: Buffer;
  pageImages: Array<{ name: string; data: Buffer }>;
  bookJson: Buffer;
}> {
  const book = getBook(userId, bookId);
  if (!book) {
    throw new BookExportError("BOOK_NOT_FOUND", "没有找到这本绘本。");
  }

  const images = await composeExportedPageImages(book, await readBookImages(userId, bookId));
  const cover = images.get("cover.webp");
  if (!cover) {
    throw new BookExportError("BOOK_INCOMPLETE", "这本绘本缺少封面图，无法发布到 R2。");
  }

  const manifest = buildBookManifest(book, new Set(images.keys()), "reader");
  const pageImages: Array<{ name: string; data: Buffer }> = [];
  for (const page of manifest.pages) {
    if (!page.image) continue;
    const image = images.get(page.image);
    if (image) pageImages.push({ name: page.image, data: image });
  }

  return {
    book,
    cover,
    pageImages,
    bookJson: serializeBookManifest(book, images, "reader"),
  };
}
