import "server-only";

import { BookStoreError, publishBook } from "@/lib/books/book-store";
import { getDatabase } from "@/lib/db/sqlite";
import { currentRevision } from "@/lib/drafts/draft-model";
import { getDraft } from "@/lib/drafts/draft-store";
import { removeMediaDirectory } from "@/lib/media/media-store";

export { getBook, listBooks } from "@/lib/books/book-store";

export async function publishDraft(userId: string, draftId: string) {
  const draft = getDraft(userId, draftId);
  if (!draft) throw new BookStoreError("BOOK_NOT_FOUND", "没有找到这份草稿。");

  const { pages } = currentRevision(draft);
  const unfinished = pages.filter((page) => page.imageStatus !== "complete" || !page.imageUrl);
  if (unfinished.length) {
    const numbers = unfinished.map((page) => page.page).join("、");
    throw new BookStoreError("BOOK_INPUT_INVALID", `以下页面的插画尚未完成：${numbers}。`);
  }
  // Exporting the same draft again replaces the book it already produced, so
  // its reading link, favorites and public flag survive a re-export.
  const published = getDatabase()
    .prepare(
      "SELECT id FROM books WHERE user_id = ? AND draft_id = ? ORDER BY created_at DESC LIMIT 1",
    )
    .get(userId, draft.id) as { id: string } | undefined;
  return publishBook(userId, {
    ...(published ? { bookId: published.id } : {}),
    title: draft.title,
    style: draft.style,
    theme: draft.theme,
    summary: draft.summary,
    isbn: draft.isbn,
    coverStyle: draft.coverStyle,
    backStyle: draft.backStyle,
    characters: draft.characters,
    pages,
  }, draft.id);
}

export async function deleteBook(userId: string, id: string) {
  const db = getDatabase();
  const row = db.prepare("SELECT id FROM books WHERE user_id = ? AND id = ?").get(userId, id);
  if (!row) return;

  // Keep the row as a retry handle until media cleanup succeeds.
  await removeMediaDirectory("books", `${userId}/${id}`);
  db.transaction(() => {
    db.prepare("DELETE FROM reading_progress WHERE user_id=? AND content_type='book' AND content_id=?").run(userId, id);
    db.prepare("DELETE FROM books WHERE user_id = ? AND id = ?").run(userId, id);
  })();
}
