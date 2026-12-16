import "server-only";

import { buildR2BookPackage } from "@/lib/books/book-export";
import { buildBookR2Folder } from "@/lib/books/book-r2-path";
import { getDatabase } from "@/lib/db/sqlite";
import { readR2Config, type R2Config } from "@/lib/storage/r2-config";
import {
  createR2KeyDeleter,
  createR2PrefixLister,
  createR2Sender,
  deleteR2Prefix,
  joinR2Key,
  uploadR2Objects,
  type R2KeyDeleter,
  type R2PrefixLister,
  type R2Sender,
  type R2UploadObject,
} from "@/lib/storage/r2-upload";

export type PublishBookToR2Options = {
  config?: R2Config;
  sender?: R2Sender;
  lister?: R2PrefixLister;
  deleter?: R2KeyDeleter;
};

/**
 * Every book lives under the shared `pictures` subdirectory so that the reader
 * worker can watch one prefix. Inner images are uploaded as individual objects;
 * `book.json` is always last and acts as the commit marker.
 */
const R2_PICTURE_SUBDIRECTORY = "pictures";
/** Image keys are overwritten in place, so readers version them with `?v=`. */
const IMMUTABLE_IMAGE_CACHE = "public, max-age=31536000, immutable";
const BOOK_JSON_CACHE = "no-cache";

/** `<directory>/pictures/<story-slug>-<id-short>/`, with a trailing slash. */
export function buildBookR2Prefix(
  config: R2Config,
  book: { id: string; title: string },
) {
  return `${joinR2Key(
    config.directory,
    R2_PICTURE_SUBDIRECTORY,
    buildBookR2Folder(book),
  )}/`;
}

/**
 * The pre-slug layout used `pictures/<bookId>/`. Exports still purge it so an
 * upgraded book does not leave a second copy behind for the reader index.
 */
function legacyBookR2Prefix(config: R2Config, bookId: string) {
  return `${joinR2Key(config.directory, R2_PICTURE_SUBDIRECTORY, bookId)}/`;
}

function readStoredPrefix(userId: string, bookId: string) {
  const row = getDatabase()
    .prepare("SELECT r2_prefix FROM books WHERE user_id = ? AND id = ?")
    .get(userId, bookId) as { r2_prefix: string | null } | undefined;
  return row?.r2_prefix ?? null;
}

function writeStoredPrefix(userId: string, bookId: string, prefix: string) {
  getDatabase()
    .prepare("UPDATE books SET r2_prefix = ? WHERE user_id = ? AND id = ?")
    .run(prefix, userId, bookId);
}

/**
 * Replaces this book's reader package in R2. The previous objects of the same
 * book are removed first so a shorter book cannot leave orphan pages behind;
 * deletion is scoped to the book's own folder (its current prefix, the legacy
 * `pictures/<bookId>/` folder and the prefix of the last export, which differs
 * after a rename). `index.json` and other books are never touched.
 */
export async function publishBookToR2(
  userId: string,
  bookId: string,
  options: PublishBookToR2Options = {},
) {
  const config = options.config ?? readR2Config();
  // Build first: an incomplete book must not delete the copy already in R2.
  const pkg = await buildR2BookPackage(userId, bookId);
  const prefix = buildBookR2Prefix(config, pkg.book);

  const lister = options.lister ?? createR2PrefixLister(config);
  const deleter = options.deleter ?? createR2KeyDeleter(config);
  const stalePrefixes = new Set([
    prefix,
    legacyBookR2Prefix(config, bookId),
  ]);
  const storedPrefix = readStoredPrefix(userId, bookId);
  if (storedPrefix) stalePrefixes.add(storedPrefix);

  const deletedKeys: string[] = [];
  for (const stalePrefix of stalePrefixes) {
    deletedKeys.push(
      ...(await deleteR2Prefix(lister, deleter, {
        bucket: config.bucket,
        prefix: stalePrefix,
      })),
    );
  }

  const objectKey = (name: string) => `${prefix}${name}`;
  const objects: R2UploadObject[] = [
    {
      key: objectKey("cover.webp"),
      body: pkg.cover,
      contentType: "image/webp",
      cacheControl: IMMUTABLE_IMAGE_CACHE,
    },
    ...pkg.pageImages.map((image) => ({
      key: objectKey(image.name),
      body: image.data,
      contentType: "image/webp",
      cacheControl: IMMUTABLE_IMAGE_CACHE,
    })),
    {
      key: objectKey("book.json"),
      body: pkg.bookJson,
      contentType: "application/json; charset=utf-8",
      // Readers must see a replaced book.json immediately; the images it points
      // at are versioned with its `version` field instead.
      cacheControl: BOOK_JSON_CACHE,
    },
  ];
  const keys = await uploadR2Objects(options.sender ?? createR2Sender(config), config.bucket, objects);
  writeStoredPrefix(userId, bookId, prefix);
  return { book: pkg.book, prefix, keys, deletedKeys };
}
