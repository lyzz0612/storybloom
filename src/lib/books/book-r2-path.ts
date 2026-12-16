/**
 * Reader package layout. Every book owns one folder under `pictures/`:
 *
 *   <directory>/pictures/<story-slug>-<id-short>/book.json
 *   <directory>/pictures/<story-slug>-<id-short>/cover.webp
 *   <directory>/pictures/<story-slug>-<id-short>/page-01.webp
 *
 * The folder name is for humans and may change when a draft is exported again
 * with a new title, so it is never an identity: `book.json` carries the real
 * book id and `pages[].image` stays a sibling file name. The reader Worker has
 * to read the id from `book.json` instead of the folder name.
 */
const SLUG_MAX_LENGTH = 40;
const ID_SHORT_LENGTH = 8;
const SLUG_FALLBACK = "book";

/**
 * Readable folder fragment of a title. Letters and digits of any script are
 * kept (Chinese titles stay readable); everything else collapses into `-`.
 */
export function slugifyBookTitle(title: string) {
  const slug = title
    .normalize("NFKC")
    .toLowerCase()
    // Control characters would make keys unreadable or break tooling.
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_MAX_LENGTH)
    .replace(/-+$/, "");
  return slug || SLUG_FALLBACK;
}

/** First 8 characters of the id, so two books with the same title stay apart. */
export function shortBookId(bookId: string) {
  const compact = bookId.replace(/[^A-Za-z0-9]/g, "").toLowerCase();
  return (compact.slice(0, ID_SHORT_LENGTH) || "0").padEnd(ID_SHORT_LENGTH, "0");
}

export function buildBookR2Folder(book: { id: string; title: string }) {
  return `${slugifyBookTitle(book.title)}-${shortBookId(book.id)}`;
}
