import "server-only";

import { buildR2BookPackage } from "@/lib/books/book-export";
import { readR2Config, type R2Config } from "@/lib/storage/r2-config";
import {
  createR2Sender,
  joinR2Key,
  uploadR2Objects,
  type R2Sender,
  type R2UploadObject,
} from "@/lib/storage/r2-upload";

export type PublishBookToR2Options = {
  config?: R2Config;
  sender?: R2Sender;
};

/**
 * Every book lives under the shared `pictures` subdirectory so that the reader
 * worker can watch one prefix. Inner images are uploaded as individual objects;
 * `book.json` is always last and acts as the commit marker.
 */
const R2_PICTURE_SUBDIRECTORY = "pictures";

export async function publishBookToR2(
  userId: string,
  bookId: string,
  options: PublishBookToR2Options = {},
) {
  const config = options.config ?? readR2Config();
  const pkg = await buildR2BookPackage(userId, bookId);
  const sender = options.sender ?? createR2Sender(config);
  const objectKey = (name: string) =>
    joinR2Key(config.directory, R2_PICTURE_SUBDIRECTORY, bookId, name);
  const objects: R2UploadObject[] = [
    {
      key: objectKey("cover.webp"),
      body: pkg.cover,
      contentType: "image/webp",
    },
    ...pkg.pageImages.map((image) => ({
      key: objectKey(image.name),
      body: image.data,
      contentType: "image/webp",
    })),
    {
      key: objectKey("book.json"),
      body: pkg.bookJson,
      contentType: "application/json; charset=utf-8",
    },
  ];
  const keys = await uploadR2Objects(sender, config.bucket, objects);
  return { book: pkg.book, keys };
}
