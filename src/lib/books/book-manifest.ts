import { bookAssetName, type PublishedBook } from "@/lib/books/book-model";

export type BookManifestScope = "reader" | "complete";

export interface BookManifestPage {
  kind: "cover" | "inner" | "back";
  page: number;
  text: string;
  image: string | null;
}

export interface BookManifest {
  id: string;
  title: string;
  summary: string;
  /** Shared cross-repository contract: single category name, "" when unset. */
  category: string;
  format: "images";
  cover: string;
  pages: BookManifestPage[];
}

/**
 * Builds the JSON contract shared by the full ZIP and the R2 reader package.
 * Images are always addressed as sibling files, hence the fixed `images`
 * format. Page images are included only when the corresponding file actually
 * exists.
 */
export function buildBookManifest(
  book: PublishedBook,
  availableImages: ReadonlySet<string>,
  scope: BookManifestScope,
): BookManifest {
  const pages = [...book.pages]
    .filter((page) => scope === "complete" || page.kind === "inner")
    .sort((left, right) => left.page - right.page)
    .map((page) => {
      const name = bookAssetName(page);
      return {
        kind: page.kind,
        page: page.page,
        text: page.text,
        image: availableImages.has(name) ? name : null,
      };
    });

  return {
    id: book.id,
    title: book.title,
    summary: book.summary,
    category: book.category,
    format: "images",
    cover: "cover.webp",
    pages,
  };
}
