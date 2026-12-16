import "server-only";

import sharp from "sharp";
import { bookAssetName, type PublishedBook } from "@/lib/books/book-model";
import { composeBackPage, composeCover } from "@/lib/books/book-pdf";
import { bookPageSnapshot } from "@/lib/book-layout";

/**
 * Exports ship a rendered cover and back cover instead of the raw illustration,
 * so the frozen label text and style are visible in every consumer — including
 * readers that only display the image. Reading inside StoryBloom keeps using
 * the raw media file and paints the same values with PageFrame.
 */
export async function composeExportedPageImages(
  book: PublishedBook,
  images: Map<string, Buffer>,
): Promise<Map<string, Buffer>> {
  const composed = new Map(images);
  for (const kind of ["cover", "back"] as const) {
    const page = book.pages.find((item) => item.kind === kind);
    if (!page) continue;
    const name = bookAssetName(page);
    const source = images.get(name);
    if (!source) continue;
    try {
      const jpeg = kind === "cover"
        ? await composeCover(book, page, source, bookPageSnapshot(book.layoutStyle, "cover"))
        : await composeBackPage(book, page, source, bookPageSnapshot(book.layoutStyle, "back"));
      composed.set(name, await sharp(jpeg).webp({ quality: 88 }).toBuffer());
    } catch {
      // A cover that cannot be rendered still exports its original illustration.
    }
  }
  return composed;
}
