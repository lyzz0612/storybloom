import "server-only";

import crypto from "node:crypto";
import { getDatabase, nowIso, withTransaction } from "@/lib/db/sqlite";
import {
  normalizeBookCategoryName,
  BOOK_CATEGORY_NAME_MAX_LENGTH,
  type BookCategorySummary,
  type PublishedBook,
} from "@/lib/books/book-model";
import { getBook } from "@/lib/books/book-store";

/**
 * Categories are a flat, single-value label owned by the account that created
 * them: the same name may exist for two parents, but never twice for one. A
 * book points at a category id, so renaming one relabels its books for free and
 * deleting one only detaches them (they become uncategorized).
 */

export class BookCategoryError extends Error {
  constructor(
    readonly code: "CATEGORY_NOT_FOUND" | "CATEGORY_INVALID" | "CATEGORY_DUPLICATE",
    message: string,
  ) {
    super(message);
    this.name = "BookCategoryError";
  }
}

type CategoryRow = {
  id: string;
  user_id: string;
  name: string;
  sort: number;
  created_at: string;
  updated_at: string;
  book_count: number;
};

function toSummary(row: CategoryRow): BookCategorySummary {
  return {
    id: row.id,
    name: row.name,
    bookCount: Number(row.book_count ?? 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function normalizeName(value: unknown) {
  const name = typeof value === "string" ? normalizeBookCategoryName(value) : null;
  if (!name) {
    throw new BookCategoryError(
      "CATEGORY_INVALID",
      `分类名称需要 1-${BOOK_CATEGORY_NAME_MAX_LENGTH} 个字。`,
    );
  }
  return name;
}

function categoryRow(userId: string, id: string) {
  return getDatabase()
    .prepare(
      `SELECT c.*, (SELECT COUNT(*) FROM books b
                    WHERE b.user_id = c.user_id AND b.category_id = c.id) AS book_count
       FROM book_categories c WHERE c.user_id = ? AND c.id = ?`,
    )
    .get(userId, id) as CategoryRow | undefined;
}

function findByName(userId: string, name: string, exceptId?: string) {
  return getDatabase()
    .prepare(
      `SELECT id FROM book_categories WHERE user_id = ? AND name = ? AND id <> ?`,
    )
    .get(userId, name, exceptId ?? "") as { id: string } | undefined;
}

function isUniqueViolation(error: unknown) {
  return error instanceof Error && /UNIQUE constraint failed/i.test(error.message);
}

/** Categories of one account with their book counts, in creation order. */
export function listBookCategories(userId: string): BookCategorySummary[] {
  const rows = getDatabase()
    .prepare(
      `SELECT c.*, (SELECT COUNT(*) FROM books b
                    WHERE b.user_id = c.user_id AND b.category_id = c.id) AS book_count
       FROM book_categories c WHERE c.user_id = ?
       ORDER BY c.sort, c.created_at, c.name`,
    )
    .all(userId) as CategoryRow[];
  return rows.map(toSummary);
}

export function getBookCategory(userId: string, id: string) {
  const row = categoryRow(userId, id);
  return row ? toSummary(row) : null;
}

export function createBookCategory(userId: string, rawName: unknown) {
  const name = normalizeName(rawName);
  if (findByName(userId, name)) {
    throw new BookCategoryError("CATEGORY_DUPLICATE", "这个分类名称已经用过了。");
  }

  const db = getDatabase();
  const now = nowIso();
  const id = crypto.randomUUID();
  const sort = db
    .prepare("SELECT COALESCE(MAX(sort), -1) + 1 FROM book_categories WHERE user_id = ?")
    .pluck()
    .get(userId) as number;
  try {
    db.prepare(
      `INSERT INTO book_categories (id, user_id, name, sort, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(id, userId, name, sort, now, now);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new BookCategoryError("CATEGORY_DUPLICATE", "这个分类名称已经用过了。");
    }
    throw error;
  }
  return getBookCategory(userId, id)!;
}

export function renameBookCategory(userId: string, id: string, rawName: unknown) {
  const name = normalizeName(rawName);
  if (!categoryRow(userId, id)) {
    throw new BookCategoryError("CATEGORY_NOT_FOUND", "没有找到这个分类。");
  }
  if (findByName(userId, name, id)) {
    throw new BookCategoryError("CATEGORY_DUPLICATE", "这个分类名称已经用过了。");
  }
  try {
    getDatabase()
      .prepare("UPDATE book_categories SET name = ?, updated_at = ? WHERE user_id = ? AND id = ?")
      .run(name, nowIso(), userId, id);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new BookCategoryError("CATEGORY_DUPLICATE", "这个分类名称已经用过了。");
    }
    throw error;
  }
  return getBookCategory(userId, id)!;
}

/**
 * Deletes the category and detaches its books in one transaction. Books,
 * illustrations and exports are untouched; they simply become uncategorized.
 */
export function deleteBookCategory(userId: string, id: string) {
  return withTransaction((db) => {
    const row = db
      .prepare("SELECT id FROM book_categories WHERE user_id = ? AND id = ?")
      .get(userId, id);
    if (!row) return false;
    db.prepare("UPDATE books SET category_id = NULL WHERE user_id = ? AND category_id = ?")
      .run(userId, id);
    db.prepare("DELETE FROM book_categories WHERE user_id = ? AND id = ?").run(userId, id);
    return true;
  });
}

/** Moves one owned book into a category, or back to uncategorized with `null`. */
export function setBookCategory(
  userId: string,
  bookId: string,
  categoryId: string | null,
): PublishedBook | null {
  const db = getDatabase();
  const book = db
    .prepare("SELECT id FROM books WHERE user_id = ? AND id = ?")
    .get(userId, bookId);
  if (!book) return null;
  if (categoryId !== null && !categoryRow(userId, categoryId)) {
    throw new BookCategoryError("CATEGORY_NOT_FOUND", "没有找到这个分类。");
  }
  db.prepare("UPDATE books SET category_id = ? WHERE user_id = ? AND id = ?")
    .run(categoryId, userId, bookId);
  return getBook(userId, bookId);
}
