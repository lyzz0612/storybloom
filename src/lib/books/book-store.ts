import "server-only";

import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { getDatabase, nowIso, withTransaction } from "@/lib/db/sqlite";
import {
  buildMediaUrl,
  readMediaObject,
  resolveMediaPath,
  writeMediaObject,
} from "@/lib/media/media-store";
import {
  BOOK_TITLE_MAX_LENGTH,
  buildBookCharactersJson,
  buildBookPages,
  buildBookStoryText,
  bookAssetName,
  countBookInnerPages,
  isSequentialBookPages,
  normalizeBookTitle,
  type BookPageKind,
  type PublishedBook,
  type PublishedBookCharacter,
} from "@/lib/books/book-model";
import type { IllustrationStyle } from "@/types";

/**
 * Published books live in the same persistent media tree as the rest of the
 * app, one directory per book:
 *
 *   books/<userId>/<bookId>/cover.webp
 *   books/<userId>/<bookId>/page-01.webp …
 *   books/<userId>/<bookId>/back.webp
 *   books/<userId>/<bookId>/story.txt
 *   books/<userId>/<bookId>/characters.json
 *
 * Publishing writes a staging directory first and swaps it into place with a
 * rename, so readers never observe a half-written book. Overwriting keeps the
 * old directory until the database row is committed and restores it if the
 * commit fails.
 */

const BOOK_BUCKET = "books";
const BOOK_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_SOURCE_IMAGE_BYTES = 16 * 1024 * 1024;
const WEBP_MAX_DIMENSION = 2048;
const WEBP_QUALITY = 88;
const MAX_PAGE_TEXT_LENGTH = 4000;
const MAX_CHARACTERS = 6;
const MAX_CHARACTER_NAME_LENGTH = 40;
const MAX_APPEARANCE_LENGTH = 300;
const ROLE_VALUES = new Set([
  "child",
  "parent",
  "grandparent",
  "sibling",
  "pet",
  "other",
]);
const STYLE_VALUES = new Set<IllustrationStyle>([
  "watercolor",
  "cartoon",
  "fairytale",
]);

export type PublishBookPageInput = {
  kind: BookPageKind;
  page: number;
  text: string;
  /** A local data URI, or an image URL of a book already owned by the user. */
  imageUrl?: string;
};

export type PublishBookInput = {
  /** Present when overwriting a published book. */
  bookId?: string;
  title: string;
  style: IllustrationStyle;
  pages: PublishBookPageInput[];
  characters: PublishedBookCharacter[];
};

export class BookStoreError extends Error {
  constructor(
    readonly code: "BOOK_NOT_FOUND" | "BOOK_INPUT_INVALID",
    message: string,
  ) {
    super(message);
    this.name = "BookStoreError";
  }
}

type StoredBookPage = {
  kind: BookPageKind;
  page: number;
  text: string;
  imagePath?: string;
};

type BookRow = {
  id: string;
  user_id: string;
  title: string;
  style: string;
  page_count: number;
  pages_snapshot: string;
  characters_snapshot: string;
  created_at: string;
  updated_at: string;
};

function bookDirectory(userId: string, bookId: string) {
  return `${userId}/${bookId}`;
}

function selectRowById(userId: string, id: string) {
  return getDatabase()
    .prepare("SELECT * FROM books WHERE user_id = ? AND id = ?")
    .get(userId, id) as BookRow | undefined;
}

function normalizeStyle(value: string): IllustrationStyle {
  return STYLE_VALUES.has(value as IllustrationStyle)
    ? (value as IllustrationStyle)
    : "watercolor";
}

function hydrate(row: BookRow): PublishedBook {
  const pages = JSON.parse(row.pages_snapshot) as StoredBookPage[];
  const characters = JSON.parse(
    row.characters_snapshot,
  ) as PublishedBookCharacter[];

  return {
    id: row.id,
    title: row.title,
    style: normalizeStyle(row.style),
    pageCount: row.page_count,
    pages: pages.map((page) => ({
      kind: page.kind,
      page: page.page,
      text: page.text,
      ...(page.imagePath &&
      page.imagePath.startsWith(`${row.user_id}/${row.id}/`)
        ? { imageUrl: buildMediaUrl(BOOK_BUCKET, page.imagePath) }
        : {}),
    })),
    characters,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function validateInput(input: PublishBookInput) {
  const title = normalizeBookTitle(input?.title ?? "");
  if (!title || title.length > BOOK_TITLE_MAX_LENGTH + 1) {
    throw new BookStoreError("BOOK_INPUT_INVALID", "绘本需要一个标题。");
  }
  if (!STYLE_VALUES.has(input.style)) {
    throw new BookStoreError("BOOK_INPUT_INVALID", "绘本画风无效。");
  }
  if (!Array.isArray(input.pages) || !isSequentialBookPages(input.pages)) {
    throw new BookStoreError(
      "BOOK_INPUT_INVALID",
      "绘本页面不完整：需要封面、连续内页和尾页。",
    );
  }
  if (
    input.pages.some(
      (page) =>
        typeof page.text !== "string" ||
        page.text.length > MAX_PAGE_TEXT_LENGTH ||
        (page.imageUrl !== undefined && typeof page.imageUrl !== "string"),
    )
  ) {
    throw new BookStoreError("BOOK_INPUT_INVALID", "绘本页面内容无效。");
  }
  if (!Array.isArray(input.characters) || input.characters.length > MAX_CHARACTERS) {
    throw new BookStoreError("BOOK_INPUT_INVALID", "角色数量超过上限。");
  }
  input.characters.forEach((character) => {
    if (
      !character ||
      typeof character.name !== "string" ||
      !character.name.trim() ||
      character.name.length > MAX_CHARACTER_NAME_LENGTH ||
      !ROLE_VALUES.has(character.role) ||
      (character.appearance !== undefined &&
        (typeof character.appearance !== "string" ||
          character.appearance.length > MAX_APPEARANCE_LENGTH))
    ) {
      throw new BookStoreError("BOOK_INPUT_INVALID", "角色信息无效。");
    }
  });

  return {
    title,
    style: input.style,
    pages: buildBookPages(input.pages),
    characters: input.characters.map((character) => ({
      name: character.name.trim(),
      role: character.role,
      ...(character.appearance?.trim()
        ? { appearance: character.appearance.trim() }
        : {}),
      ...(character.familyCharacterId
        ? { familyCharacterId: character.familyCharacterId }
        : {}),
    })),
  };
}

function decodeImageDataUri(source: string) {
  const match = /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(
    source,
  );
  return match ? Buffer.from(match[1], "base64") : null;
}

/**
 * Reads the bytes behind a page image. A data URI comes from the local draft;
 * an already published URL/path is read straight from the owned directory, so
 * re-publishing without regenerating keeps the original illustrations.
 */
async function readSourceImage(source: string | undefined, userId: string) {
  if (!source) return null;
  if (source.startsWith("data:")) return decodeImageDataUri(source);

  const prefix = `/api/media/${BOOK_BUCKET}/`;
  const candidate = source.startsWith(prefix)
    ? decodeURIComponent(source.slice(prefix.length))
    : source;
  if (!candidate.startsWith(`${userId}/`)) return null;

  const object = await readMediaObject(BOOK_BUCKET, candidate);
  return object?.data ?? null;
}

async function toWebp(bytes: Buffer) {
  return sharp(bytes, { limitInputPixels: 30_000_000 })
    .rotate()
    .resize({
      width: WEBP_MAX_DIMENSION,
      height: WEBP_MAX_DIMENSION,
      fit: "inside",
      withoutEnlargement: true,
    })
    .webp({ quality: WEBP_QUALITY })
    .toBuffer();
}

async function pathExists(target: string) {
  try {
    await fs.stat(target);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

export function listBooks(userId: string) {
  const rows = getDatabase()
    .prepare("SELECT * FROM books WHERE user_id = ? ORDER BY updated_at DESC")
    .all(userId) as BookRow[];
  return rows.map(hydrate);
}

export function getBook(userId: string, id: string) {
  const row = selectRowById(userId, id);
  return row ? hydrate(row) : null;
}

export async function publishBook(
  userId: string,
  rawInput: PublishBookInput,
): Promise<PublishedBook> {
  const input = validateInput(rawInput);

  if (rawInput.bookId && !BOOK_ID_PATTERN.test(rawInput.bookId)) {
    throw new BookStoreError("BOOK_NOT_FOUND", "没有找到要覆盖的绘本。");
  }
  const existing = rawInput.bookId
    ? selectRowById(userId, rawInput.bookId)
    : undefined;
  if (rawInput.bookId && !existing) {
    // An id owned by somebody else must look exactly like a missing id.
    throw new BookStoreError("BOOK_NOT_FOUND", "没有找到要覆盖的绘本。");
  }

  const bookId = existing?.id ?? crypto.randomUUID();
  const directory = bookDirectory(userId, bookId);
  const now = nowIso();
  const orderedPages = [...input.pages].sort((a, b) => a.page - b.page);

  // Bytes are read before anything is moved: overwriting reads from the very
  // directory that is about to be replaced.
  const images = new Map<number, Buffer>();
  for (const page of orderedPages) {
    const source = await readSourceImage(page.imageUrl, userId);
    if (!source || source.length === 0 || source.length > MAX_SOURCE_IMAGE_BYTES) {
      continue;
    }
    try {
      images.set(page.page, await toWebp(source));
    } catch {
      // A corrupted upload must not block publishing the rest of the book;
      // the page simply stays text-only, like a page whose image failed.
    }
  }

  const storedPages: StoredBookPage[] = orderedPages.map((page) => {
    const image = images.get(page.page);
    return {
      kind: page.kind,
      page: page.page,
      text: page.text,
      ...(image ? { imagePath: `${directory}/${bookAssetName(page)}` } : {}),
    };
  });
  const storedCharacters: PublishedBookCharacter[] = input.characters;

  const stagingDirectory = `${userId}/.staging-${bookId}-${crypto.randomUUID()}`;
  for (const page of orderedPages) {
    const image = images.get(page.page);
    if (!image) continue;
    await writeMediaObject({
      bucket: BOOK_BUCKET,
      path: `${stagingDirectory}/${bookAssetName(page)}`,
      data: image,
      contentType: "image/webp",
    });
  }
  await writeMediaObject({
    bucket: BOOK_BUCKET,
    path: `${stagingDirectory}/story.txt`,
    data: Buffer.from(
      buildBookStoryText({ title: input.title, pages: orderedPages }),
      "utf8",
    ),
    contentType: "text/plain; charset=utf-8",
  });
  await writeMediaObject({
    bucket: BOOK_BUCKET,
    path: `${stagingDirectory}/characters.json`,
    data: Buffer.from(buildBookCharactersJson(storedCharacters), "utf8"),
    contentType: "application/json; charset=utf-8",
  });

  const target = resolveMediaPath(BOOK_BUCKET, directory).absolutePath;
  const staging = resolveMediaPath(BOOK_BUCKET, stagingDirectory).absolutePath;
  const backupDirectory = `${userId}/.backup-${bookId}-${crypto.randomUUID()}`;
  const backup = resolveMediaPath(BOOK_BUCKET, backupDirectory).absolutePath;

  const hadExistingDirectory = existing ? await pathExists(target) : false;
  await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });

  try {
    if (hadExistingDirectory) await fs.rename(target, backup);
    await fs.rename(staging, target);
  } catch (error) {
    if (hadExistingDirectory && !(await pathExists(target))) {
      await fs.rename(backup, target).catch(() => undefined);
    }
    await fs.rm(staging, { recursive: true, force: true });
    throw error;
  }

  try {
    withTransaction((db) => {
      db.prepare(
        `INSERT INTO books (id, user_id, title, style, page_count, pages_snapshot, characters_snapshot, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title,
           style = excluded.style,
           page_count = excluded.page_count,
           pages_snapshot = excluded.pages_snapshot,
           characters_snapshot = excluded.characters_snapshot,
           updated_at = excluded.updated_at`,
      ).run(
        bookId,
        userId,
        input.title,
        input.style,
        countBookInnerPages(orderedPages),
        JSON.stringify(storedPages),
        JSON.stringify(storedCharacters),
        existing?.created_at || now,
        now,
      );
    });
  } catch (error) {
    // Put the previous book back so the database never points at files that
    // belong to a different publish attempt.
    await fs.rm(target, { recursive: true, force: true });
    if (hadExistingDirectory) {
      await fs.rename(backup, target).catch(() => undefined);
    }
    throw error;
  }

  if (hadExistingDirectory) {
    await fs.rm(backup, { recursive: true, force: true });
  }

  return hydrate(selectRowById(userId, bookId)!);
}
