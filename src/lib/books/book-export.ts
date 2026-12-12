import "server-only";

import {
  buildBookArchiveFileName,
  type PublishedBook,
} from "@/lib/books/book-model";
import { getBook } from "@/lib/books/book-store";
import { createZip } from "@/lib/books/zip";
import { listMediaObjects, readMediaObject } from "@/lib/media/media-store";

/**
 * Packs a published book into a ZIP that mirrors its on-disk layout. The
 * directory is the source of truth, so the archive always contains exactly what
 * readers see: illustrations, story.txt and characters.json.
 */

const BOOK_BUCKET = "books";
const BOOK_ASSET_PATTERN =
  /^(?:cover\.webp|page-\d{2}\.webp|back\.webp|story\.txt|characters\.json)$/;

export class BookExportError extends Error {
  constructor(
    readonly code: "BOOK_NOT_FOUND" | "BOOK_EMPTY",
    message: string,
  ) {
    super(message);
    this.name = "BookExportError";
  }
}

function assetRank(name: string) {
  if (name === "cover.webp") return 0;
  if (name.startsWith("page-")) return 1;
  if (name === "back.webp") return 2;
  if (name === "story.txt") return 3;
  return 4;
}

export async function buildBookArchive(
  userId: string,
  bookId: string,
): Promise<{ book: PublishedBook; fileName: string; archive: Buffer; entries: string[] }> {
  const book = getBook(userId, bookId);
  if (!book) {
    throw new BookExportError("BOOK_NOT_FOUND", "没有找到这本绘本。");
  }

  const directory = `${userId}/${bookId}`;
  const objects = await listMediaObjects(BOOK_BUCKET, directory);
  const assets = objects
    .filter((object) => {
      const rest = object.path.slice(directory.length + 1);
      return !rest.includes("/") && BOOK_ASSET_PATTERN.test(rest);
    })
    .map((object) => object.path.slice(directory.length + 1))
    .sort((left, right) => {
      const byRank = assetRank(left) - assetRank(right);
      return byRank !== 0 ? byRank : left.localeCompare(right);
    });

  const entries: Array<{ name: string; data: Uint8Array }> = [];
  for (const name of assets) {
    const object = await readMediaObject(BOOK_BUCKET, `${directory}/${name}`);
    if (!object) continue;
    entries.push({ name, data: object.data });
  }

  if (!entries.length) {
    throw new BookExportError("BOOK_EMPTY", "这本绘本还没有可导出的文件。");
  }

  return {
    book,
    fileName: buildBookArchiveFileName(book),
    archive: createZip(entries),
    entries: entries.map((entry) => entry.name),
  };
}
