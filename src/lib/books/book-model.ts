/**
 * A published book is a frozen picture book: cover, inner pages and back page
 * with the text and illustrations that existed at publish time. Reading it
 * never depends on the source draft.
 */
import type { DraftCharacterRole } from "@/lib/draft-characters";
import type { DraftCharacterReference } from "@/lib/draft-characters";
import type { IllustrationStyle } from "@/types";
import type { BookLayoutSnapshot, BookThemeId } from "@/lib/book-layout";

export type BookPageKind = "cover" | "inner" | "back";

export interface BookPageLike {
  kind: BookPageKind;
  /** Cover is 0, inner pages are 1..pageCount, the back page is pageCount + 1. */
  page: number;
  text: string;
  imageUrl?: string;
}

export interface PublishedBookPage {
  kind: BookPageKind;
  page: number;
  text: string;
  imageUrl?: string;
}

export interface PublishedBookCharacter {
  name: string;
  role: DraftCharacterRole;
  appearance?: string;
  familyCharacterId?: string;
  referenceImage?: DraftCharacterReference;
}

export interface PublishedBook {
  id: string;
  /**
   * Cache-busting token that changes on every publication of this book, so an
   * overwritten book never keeps serving the previous images from a browser,
   * CDN or R2 cache. Appended to image URLs and exported in `book.json`.
   */
  version?: string;
  draftId?: string;
  publishedAt?: string;
  /** Shared on the home page for everyone, including signed-out visitors. */
  isPublic: boolean;
  title: string;
  style: IllustrationStyle;
  theme: BookThemeId;
  /** Short summary printed on the cover; empty when absent. */
  summary: string;
  /** Optional ISBN/barcode line printed on the back cover; empty when absent. */
  isbn: string;
  /** Concrete page style frozen at publish time; reading/PDF only use this. */
  layoutStyle: BookLayoutSnapshot;
  /** Inner page count; cover and back page are always additional. */
  pageCount: number;
  pages: PublishedBookPage[];
  characters: PublishedBookCharacter[];
  /** Category name frozen for exports; empty when the book is uncategorized. */
  category: string;
  /** Owner-scoped category id used by the edit controls; null when unset. */
  categoryId: string | null;
  createdAt: string;
  updatedAt: string;
}

export const BOOK_TITLE_MAX_LENGTH = 60;
export const BOOK_INNER_PAGE_MIN = 1;
export const BOOK_INNER_PAGE_MAX = 16;
export const BOOK_CATEGORY_NAME_MAX_LENGTH = 20;

/** A category owned by one user, with how many of their books use it. */
export interface BookCategorySummary {
  id: string;
  name: string;
  bookCount: number;
  createdAt: string;
  updatedAt: string;
}

/** Trimmed single-line name, or null when it is empty or too long. */
export function normalizeBookCategoryName(value: string) {
  const name = value.trim().replace(/\s+/g, " ");
  if (!name || name.length > BOOK_CATEGORY_NAME_MAX_LENGTH) return null;
  return name;
}

export function countBookInnerPages(pages: Array<Pick<BookPageLike, "kind">>) {
  return pages.filter((page) => page.kind === "inner").length;
}

/** File name inside `books/<id>/`; matches the export layout. */
export function bookAssetName(page: Pick<BookPageLike, "kind" | "page">) {
  if (page.kind === "cover") return "cover.webp";
  if (page.kind === "back") return "back.webp";
  return `page-${String(page.page).padStart(2, "0")}.webp`;
}

/** Reads a shared book's image without a session, only while it stays public. */
export function publicBookAssetUrl(bookId: string, asset: string, version?: string) {
  const url = `/api/public-books/${encodeURIComponent(bookId)}/${encodeURIComponent(asset)}`;
  return version ? `${url}?v=${encodeURIComponent(version)}` : url;
}

export interface PublicBookPreviewPage {
  kind: BookPageKind;
  page: number;
  text: string;
  imageUrl?: string;
}

/** A public book as the home page renders it: no session-only URLs. */
export interface PublicBookPreview {
  id: string;
  title: string;
  summary: string;
  /** Category name shown on the home shelf; empty when uncategorized. */
  category: string;
  publishedAt?: string;
  pageCount: number;
  pages: PublicBookPreviewPage[];
}

export function toPublicBookPreview(book: PublishedBook): PublicBookPreview {
  return {
    id: book.id,
    title: book.title,
    summary: book.summary,
    category: book.category,
    ...(book.publishedAt ? { publishedAt: book.publishedAt } : {}),
    pageCount: book.pageCount,
    pages: [...book.pages]
      .sort((a, b) => a.page - b.page)
      .map((page) => ({
        kind: page.kind,
        page: page.page,
        text: page.text,
        ...(page.imageUrl
          ? { imageUrl: publicBookAssetUrl(book.id, bookAssetName(page), book.version) }
          : {}),
      })),
  };
}

function sortPages<T extends Pick<BookPageLike, "page">>(pages: T[]) {
  return [...pages].sort((a, b) => a.page - b.page);
}

/**
 * Copies the draft pages into a publish snapshot. Text is taken verbatim; the
 * source pages are never mutated.
 */
export function buildBookPages(pages: BookPageLike[]): PublishedBookPage[] {
  return sortPages(pages).map((page) => ({
    kind: page.kind,
    page: page.page,
    text: page.text,
    ...(page.imageUrl ? { imageUrl: page.imageUrl } : {}),
  }));
}

export function isSequentialBookPages(pages: BookPageLike[]) {
  const ordered = sortPages(pages);
  if (!ordered.length) return false;

  const covers = ordered.filter((page) => page.kind === "cover");
  const backs = ordered.filter((page) => page.kind === "back");
  const inner = ordered.filter((page) => page.kind === "inner");
  if (covers.length !== 1 || backs.length !== 1) return false;
  if (covers[0].page !== 0) return false;
  if (inner.length < BOOK_INNER_PAGE_MIN || inner.length > BOOK_INNER_PAGE_MAX) {
    return false;
  }
  return (
    inner.every((page, index) => page.page === index + 1) &&
    backs[0].page === inner.length + 1
  );
}

/** Include distinct cover copy without repeating the book title. */
export function buildBookStoryText(book: {
  title: string;
  pages: Array<Pick<BookPageLike, "kind" | "page" | "text">>;
}) {
  const ordered = sortPages(book.pages);
  const cover = ordered.find(page => page.kind === "cover")?.text.trim();
  const inner = ordered.filter((page) => page.kind === "inner");
  const back = ordered.find((page) => page.kind === "back");
  const blocks = [
    book.title.trim(),
    cover && cover !== book.title.trim() ? cover : "",
    ...inner.map((page) => page.text.trim()).filter(Boolean),
    back?.text.trim() || "",
  ].filter(Boolean);
  return `${blocks.join("\n\n")}\n`;
}

/** Plain JSON for `characters.json`; ids from the draft are not frozen. */
export function buildBookCharactersJson(characters: PublishedBookCharacter[]) {
  return `${JSON.stringify(
    characters.map((character) => ({
      name: character.name,
      role: character.role,
      ...(character.appearance ? { appearance: character.appearance } : {}),
      ...(character.familyCharacterId
        ? { familyCharacterId: character.familyCharacterId }
        : {}),
      ...(character.referenceImage ? { referenceImage: character.referenceImage } : {}),
    })),
    null,
    2,
  )}\n`;
}

/**
 * Everything a new draft needs when the family opens a published book to edit
 * it. This is a one-way copy: the new draft has its own ids and never writes
 * back to the book.
 */
export function bookToDraftSeed(book: PublishedBook) {
  const ordered = sortPages(book.pages);
  const cover = ordered.find((page) => page.kind === "cover");
  const back = ordered.find((page) => page.kind === "back");
  const inner = ordered.filter((page) => page.kind === "inner");

  return {
    title: book.title,
    theme: book.theme,
    summary: book.summary,
    isbn: book.isbn,
    coverText: cover?.text ?? "",
    backText: back?.text ?? "",
    innerTexts: inner.map((page) => page.text),
    style: book.style,
    characters: book.characters,
    imagesByPage: Object.fromEntries(
      ordered
        .filter((page) => page.imageUrl)
        .map((page) => [page.page, page.imageUrl as string]),
    ) as Record<number, string>,
  };
}

export function normalizeBookTitle(title: string) {
  const trimmed = title.trim();
  return trimmed.length > BOOK_TITLE_MAX_LENGTH
    ? `${trimmed.slice(0, BOOK_TITLE_MAX_LENGTH)}…`
    : trimmed;
}

/**
 * Download name for a book archive. Forbidden file-system characters are
 * replaced instead of dropped so two different titles rarely collapse into the
 * same name.
 */
export function buildBookArchiveFileName(
  book: Pick<PublishedBook, "id" | "title">,
) {
  const safe = book.title
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .replace(/^\.+|\.+$/g, "")
    .slice(0, 60)
    .trim();
  return `${safe || `book-${book.id}`}.zip`;
}
