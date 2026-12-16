import "server-only";

import { listPublicBooks } from "@/lib/books/book-store";
import type { PublicBookPreview } from "@/lib/books/book-model";

const HOME_PUBLIC_BOOK_LIMIT = 6;

/**
 * Shared books for the home shelf. The built-in sample books keep the page
 * usable when the database is not reachable.
 */
export function listHomePublicBooks(): PublicBookPreview[] {
  try {
    return listPublicBooks(HOME_PUBLIC_BOOK_LIMIT);
  } catch (error) {
    console.error("[home] public books unavailable", error);
    return [];
  }
}
