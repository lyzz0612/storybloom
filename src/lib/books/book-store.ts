import "server-only";

import crypto from "node:crypto";
import fs from "node:fs/promises";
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
  toPublicBookPreview,
  type BookPageKind,
  type PublishedBook,
  type PublishedBookCharacter,
} from "@/lib/books/book-model";
import type { IllustrationStyle } from "@/types";
import {
  BOOK_ISBN_MAX_LENGTH,
  BOOK_SUMMARY_MAX_LENGTH,
  DEFAULT_BOOK_THEME_ID,
  normalizeBookIsbn,
  normalizeBookLayoutSnapshot,
  normalizeBookPageStyleOverrides,
  normalizeBookSummary,
  resolveBookPageSnapshot,
  type BookLayoutSnapshot,
  type BookPageStyleOverrides,
  type BookThemeId,
} from "@/lib/book-layout";
import {
  buildBookLayoutSnapshot,
  getBookPageElementDefaults,
  resolveBookLayoutPresetId,
  resolveStylePresetId,
} from "@/lib/book-style-presets";
import { DEFAULT_STYLE_PRESET_ID } from "@/lib/illustration-style-spines";
import { withResolvedFontStack, withResolvedPageFonts } from "@/lib/fonts/font-registry";
import { isValidCharacterReference } from "@/lib/draft-characters";

/** Fills every `fontStack` a published snapshot needs, leaving frozen ones alone. */
function freezeFontStacks(layout: BookLayoutSnapshot): BookLayoutSnapshot {
  return {
    ...withResolvedFontStack(layout),
    ...(layout.cover ? { cover: withResolvedPageFonts(layout.cover) } : {}),
    ...(layout.back ? { back: withResolvedFontStack(layout.back) } : {}),
  };
}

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
 * rename, so readers never observe a half-written book. Re-exporting a draft
 * overwrites the book it produced before, keeping that id: the old directory is
 * moved aside and the new one replaces it, so a shorter book leaves no orphan
 * pages behind.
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
export type PublishBookPageInput = {
  kind: BookPageKind;
  page: number;
  text: string;
  /** A local data URI, or an image URL of a book already owned by the user. */
  imageUrl?: string;
};

export type PublishBookInput = {
  /**
   * Existing book to overwrite. Its id, public flag, category, creation time
   * and reading progress stay as they are, so links and favorites keep working.
   */
  bookId?: string;
  title: string;
  style: IllustrationStyle;
  theme?: BookThemeId;
  summary?: string;
  isbn?: string;
  /** Cover / back-cover overrides; unset fields freeze the global values. */
  coverStyle?: BookPageStyleOverrides;
  backStyle?: BookPageStyleOverrides;
  pages: PublishBookPageInput[];
  characters: PublishedBookCharacter[];
};

export class BookStoreError extends Error {
  constructor(
    readonly code: "BOOK_NOT_FOUND" | "BOOK_INPUT_INVALID" | "BOOK_REPLACE_CONFLICT",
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
  draft_id: string | null;
  published_at: string | null;
  user_id: string;
  title: string;
  style: string;
  theme: string | null;
  summary: string | null;
  isbn: string | null;
  layout_style: string | null;
  page_count: number;
  pages_snapshot: string;
  characters_snapshot: string;
  is_public: number;
  category_id: string | null;
  /** Joined from `book_categories`; null when the book is uncategorized. */
  category_name: string | null;
  created_at: string;
  updated_at: string;
};

/** Every read joins the owner-scoped category so `category` is always a name. */
const BOOK_SELECT = `SELECT b.*, c.name AS category_name
  FROM books b
  LEFT JOIN book_categories c ON c.id = b.category_id AND c.user_id = b.user_id`;

function bookDirectory(userId: string, bookId: string) {
  return `${userId}/${bookId}`;
}

function selectRowById(userId: string, id: string) {
  return getDatabase()
    .prepare(`${BOOK_SELECT} WHERE b.user_id = ? AND b.id = ?`)
    .get(userId, id) as BookRow | undefined;
}

function normalizeStyle(value: string): IllustrationStyle {
  return value.trim() || DEFAULT_STYLE_PRESET_ID;
}

/**
 * Changes whenever the frozen content of a book changes. It is appended to
 * every image URL, so overwriting a book moves readers off the old bytes even
 * though the file names (`page-01.webp` …) stay the same and media is cached
 * immutably by the browser and any CDN in front of it.
 */
function bookVersion(row: BookRow) {
  return crypto
    .createHash("sha256")
    .update(
      `${row.updated_at}|${row.pages_snapshot}|${row.characters_snapshot}|${row.layout_style ?? ""}`,
    )
    .digest("hex")
    .slice(0, 10);
}

function hydrate(row: BookRow): PublishedBook {
  const version = bookVersion(row);
  const pages = JSON.parse(row.pages_snapshot) as StoredBookPage[];
  const characters = JSON.parse(
    row.characters_snapshot,
  ) as PublishedBookCharacter[];
  let layoutStyle: BookLayoutSnapshot | null = null;
  if (row.layout_style) {
    try {
      layoutStyle = normalizeBookLayoutSnapshot(JSON.parse(row.layout_style));
    } catch {
      layoutStyle = null;
    }
  }

  return {
    id: row.id,
    version,
    ...(row.draft_id ? { draftId: row.draft_id } : {}),
    publishedAt: row.published_at ?? row.created_at,
    isPublic: row.is_public === 1,
    title: row.title,
    style: normalizeStyle(row.style),
    theme: row.theme || DEFAULT_BOOK_THEME_ID,
    layoutStyle: freezeFontStacks(layoutStyle ?? buildBookLayoutSnapshot(row.theme)),
    summary: normalizeBookSummary(row.summary),
    isbn: normalizeBookIsbn(row.isbn),
    category: row.category_name ?? "",
    categoryId: row.category_id,
    pageCount: row.page_count,
    pages: pages.map((page) => ({
      kind: page.kind,
      page: page.page,
      text: page.text,
      ...(page.imagePath &&
      page.imagePath.startsWith(`${row.user_id}/${row.id}/`)
        ? { imageUrl: `${buildMediaUrl(BOOK_BUCKET, page.imagePath)}?v=${version}` }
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
  if (typeof input.style !== "string" || !input.style.trim()) {
    throw new BookStoreError("BOOK_INPUT_INVALID", "绘本画风无效。");
  }
  if (
    (input.summary !== undefined &&
      (typeof input.summary !== "string" || input.summary.length > BOOK_SUMMARY_MAX_LENGTH)) ||
    (input.isbn !== undefined &&
      (typeof input.isbn !== "string" || input.isbn.length > BOOK_ISBN_MAX_LENGTH))
  ) {
    throw new BookStoreError("BOOK_INPUT_INVALID", "绘本封面信息无效。");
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
          character.appearance.length > MAX_APPEARANCE_LENGTH)) ||
        (character.referenceImage !== undefined &&
          !isValidCharacterReference(character.referenceImage))
    ) {
      throw new BookStoreError("BOOK_INPUT_INVALID", "角色信息无效。");
    }
  });

  return {
    title,
    style: resolveStylePresetId(input.style),
    theme: resolveBookLayoutPresetId(input.theme),
    summary: normalizeBookSummary(input.summary),
    isbn: normalizeBookIsbn(input.isbn),
    coverStyle: normalizeBookPageStyleOverrides(input.coverStyle) ?? undefined,
    backStyle: normalizeBookPageStyleOverrides(input.backStyle) ?? undefined,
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
      ...(character.referenceImage
        ? { referenceImage: character.referenceImage }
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
  // Published URLs carry a cache-busting `?v=` token; only the path matters.
  const [path] = source.split(/[?#]/);

  const draftPrefix = "/api/media/drafts/";
  if (path.startsWith(draftPrefix)) {
    let candidate: string;
    try {
      candidate = decodeURIComponent(path.slice(draftPrefix.length));
    } catch {
      return null;
    }
    const [owner, draftId, file, ...extra] = candidate.split("/");
    if (owner !== userId || !draftId || !/^[A-Za-z0-9_-]{1,80}$/.test(draftId) || extra.length ||
        !/^[A-Za-z0-9_-]+\.webp$/.test(file)) return null;
    const owned = getDatabase().prepare("SELECT 1 FROM drafts WHERE user_id = ? AND id = ?").get(userId, draftId);
    if (!owned) return null;
    const object = await readMediaObject("drafts", candidate);
    return object?.data ?? null;
  }

  const prefix = `/api/media/${BOOK_BUCKET}/`;
  let candidate: string;
  try {
    candidate = path.startsWith(prefix)
      ? decodeURIComponent(path.slice(prefix.length))
      : path;
  } catch {
    return null;
  }
  const [owner, id, file, ...extra] = candidate.split("/");
  if (owner !== userId || !id || !BOOK_ID_PATTERN.test(id) || extra.length ||
      !/^(cover|back|page-\d{2})\.webp$/.test(file) || !selectRowById(userId, id)) return null;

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

export function listBooks(userId: string) {
  const rows = getDatabase()
    .prepare(`${BOOK_SELECT} WHERE b.user_id = ? ORDER BY b.updated_at DESC`)
    .all(userId) as BookRow[];
  return rows.map(hydrate);
}

/**
 * Books of one category. `null` selects the uncategorized shelf, so the UI never
 * has to treat "no category" as a fake category row.
 */
export function listBooksByCategory(userId: string, categoryId: string | null) {
  const rows = getDatabase()
    .prepare(
      categoryId === null
        ? `${BOOK_SELECT} WHERE b.user_id = ? AND b.category_id IS NULL ORDER BY b.updated_at DESC`
        : `${BOOK_SELECT} WHERE b.user_id = ? AND b.category_id = ? ORDER BY b.updated_at DESC`,
    )
    .all(...(categoryId === null ? [userId] : [userId, categoryId])) as BookRow[];
  return rows.map(hydrate);
}

export function getBook(userId: string, id: string) {
  const row = selectRowById(userId, id);
  return row ? hydrate(row) : null;
}

/** Only the owner can share or unshare their book. */
export function setBookPublic(userId: string, id: string, isPublic: boolean) {
  const row = selectRowById(userId, id);
  if (!row) return null;
  getDatabase()
    .prepare("UPDATE books SET is_public = ? WHERE user_id = ? AND id = ?")
    .run(isPublic ? 1 : 0, userId, id);
  return getBook(userId, id);
}

/**
 * Shared books for the home page, newest first. The audience is signed out, so
 * the result only carries the public image URLs instead of session media.
 */
export function listPublicBooks(limit = 6) {
  const rows = getDatabase()
    .prepare(
      `${BOOK_SELECT} WHERE b.is_public = 1
       ORDER BY COALESCE(b.published_at, b.created_at) DESC, b.created_at DESC
       LIMIT ?`,
    )
    .all(limit) as BookRow[];
  return rows.map((row) => toPublicBookPreview(hydrate(row)));
}

/** Owner of a shared book; used to resolve its public image without a session. */
export function findPublicBookOwner(id: string) {
  const row = getDatabase()
    .prepare("SELECT user_id FROM books WHERE id = ? AND is_public = 1")
    .get(id) as { user_id: string } | undefined;
  return row?.user_id ?? null;
}

export async function publishBook(
  userId: string,
  rawInput: PublishBookInput,
  draftId?: string,
): Promise<PublishedBook> {
  const input = validateInput(rawInput);
  // The cover and back cover freeze their own resolved style so a later admin
  // edit cannot change a published book.
  const baseLayout = buildBookLayoutSnapshot(input.theme);
  const elementDefaults = getBookPageElementDefaults();
  const layoutStyle: BookLayoutSnapshot = freezeFontStacks({
    ...baseLayout,
    cover: resolveBookPageSnapshot(baseLayout, input.coverStyle, elementDefaults.cover),
    back: resolveBookPageSnapshot(baseLayout, input.backStyle, elementDefaults.back),
  });

  const existing = rawInput.bookId ? selectRowById(userId, rawInput.bookId) : undefined;
  if (rawInput.bookId && !existing) {
    throw new BookStoreError("BOOK_NOT_FOUND", "没有找到要替换的绘本。");
  }
  // Replacing must never steal a book from another draft: that draft would then
  // overwrite a book it does not own on its next publish.
  if (existing && draftId && existing.draft_id && existing.draft_id !== draftId) {
    throw new BookStoreError(
      "BOOK_REPLACE_CONFLICT",
      "这本绘本来自另一份草稿，不能替换。请选择发布为新绘本。",
    );
  }

  // Overwriting reuses the book id: reading links, favorites, reading progress,
  // the public flag and the category all point at it.
  const bookId = existing?.id ?? crypto.randomUUID();
  const directory = bookDirectory(userId, bookId);
  const now = nowIso();
  const orderedPages = [...input.pages].sort((a, b) => a.page - b.page);

  const images = new Map<number, Buffer>();
  for (const page of orderedPages) {
    const source = await readSourceImage(page.imageUrl, userId);
    if (source?.length && source.length <= MAX_SOURCE_IMAGE_BYTES) {
      const image = await toWebp(source).catch(() => null);
      if (image) images.set(page.page, image);
    }
    if (draftId && !images.has(page.page)) {
      throw new BookStoreError("BOOK_INPUT_INVALID", `页面 ${page.page} 的插画不可用。`);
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
  const backupDirectory = `${userId}/.trash-${bookId}-${crypto.randomUUID()}`;
  const target = resolveMediaPath(BOOK_BUCKET, directory).absolutePath;
  const staging = resolveMediaPath(BOOK_BUCKET, stagingDirectory).absolutePath;
  const backup = resolveMediaPath(BOOK_BUCKET, backupDirectory).absolutePath;
  const replaced = await pathExists(target);
  let swapped = false;
  try {
    await stageBook(stagingDirectory, orderedPages, images, input.title, storedCharacters);
    // The new directory always starts empty, so a book that lost pages cannot
    // keep stale page images around. The old one only goes away once the swap
    // succeeded and the row is written.
    if (replaced) await fs.rename(target, backup);
    await fs.rename(staging, target);
    swapped = true;
    withTransaction((db) => {
      if (draftId) {
        // One draft owns at most one book: it is what the next publish replaces
        // by default, so a stale binding would make it overwrite the wrong book.
        db.prepare(
          "UPDATE books SET draft_id = NULL WHERE user_id = ? AND draft_id = ? AND id <> ?",
        ).run(userId, draftId, bookId);
      }
      if (existing) {
        db.prepare(
          `UPDATE books SET title = ?, style = ?, theme = ?, summary = ?, isbn = ?, page_count = ?,
                            pages_snapshot = ?, characters_snapshot = ?, layout_style = ?,
                            draft_id = COALESCE(?, draft_id), published_at = COALESCE(published_at, ?),
                            updated_at = ?
           WHERE user_id = ? AND id = ?`,
        ).run(
          input.title, input.style, input.theme, input.summary, input.isbn, countBookInnerPages(orderedPages),
          JSON.stringify(storedPages), JSON.stringify(storedCharacters), JSON.stringify(layoutStyle),
          draftId ?? null, now, now, userId, bookId,
        );
        return;
      }
      db.prepare(
        `INSERT INTO books (id, user_id, title, style, theme, summary, isbn, page_count, pages_snapshot,
                            characters_snapshot, layout_style, created_at, updated_at, draft_id, published_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        bookId, userId, input.title, input.style, input.theme, input.summary, input.isbn, countBookInnerPages(orderedPages),
        JSON.stringify(storedPages), JSON.stringify(storedCharacters), JSON.stringify(layoutStyle),
        now, now, draftId ?? null, now,
      );
    });
    if (replaced) await fs.rm(backup, { recursive: true, force: true });
  } catch (error) {
    if (swapped) await fs.rm(target, { recursive: true, force: true });
    if (replaced) await fs.rename(backup, target).catch(() => undefined);
    await fs.rm(staging, { recursive: true, force: true });
    throw error;
  }
  return hydrate(selectRowById(userId, bookId)!);
}

async function pathExists(absolutePath: string) {
  try {
    await fs.stat(absolutePath);
    return true;
  } catch {
    return false;
  }
}

async function stageBook(
  stagingDirectory: string,
  orderedPages: PublishBookPageInput[],
  images: Map<number, Buffer>,
  title: string,
  storedCharacters: PublishedBookCharacter[],
) {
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
      buildBookStoryText({ title, pages: orderedPages }),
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
}
