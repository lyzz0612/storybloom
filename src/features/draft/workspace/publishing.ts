import type { PublishedBook } from "@/lib/books/book-model";

/** Sentinel choice meaning "do not replace anything, publish a new book". */
export const NEW_BOOK_TARGET = "new";

export type PublishTargetOption = {
  id: string;
  title: string;
  /** First 8 characters of the id, so two books with the same title differ. */
  code: string;
  /** True for the book this draft already produced. */
  bound: boolean;
};

/**
 * Books this draft may replace: its own book plus books no draft is bound to.
 * A book owned by another draft is left out, because replacing it would steal
 * that draft's binding and make its next publish overwrite the wrong book.
 */
export function publishTargetOptions(
  books: PublishedBook[],
  draftId: string,
): PublishTargetOption[] {
  return books
    .filter((book) => !book.draftId || book.draftId === draftId)
    .sort((left, right) =>
      Number(right.draftId === draftId) - Number(left.draftId === draftId) ||
      right.updatedAt.localeCompare(left.updatedAt),
    )
    .map((book) => ({
      id: book.id,
      title: book.title,
      code: book.id.slice(0, 8),
      bound: book.draftId === draftId,
    }));
}

/** The draft's own book is preselected; otherwise publishing new is the default. */
export function defaultPublishTarget(options: PublishTargetOption[]) {
  return options.find((option) => option.bound)?.id ?? NEW_BOOK_TARGET;
}
