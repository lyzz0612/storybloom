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

export async function publishBookToR2(
  userId: string,
  bookId: string,
  options: PublishBookToR2Options = {},
) {
  const config = options.config ?? readR2Config();
  const pkg = await buildR2BookPackage(userId, bookId);
  const sender = options.sender ?? createR2Sender(config);
  const objects: R2UploadObject[] = [
    {
      key: joinR2Key(config.directory, bookId, "cover.webp"),
      body: pkg.cover,
      contentType: "image/webp",
    },
    {
      key: joinR2Key(config.directory, bookId, "images.zip"),
      body: pkg.imagesZip,
      contentType: "application/zip",
    },
    {
      key: joinR2Key(config.directory, bookId, "book.json"),
      body: pkg.bookJson,
      contentType: "application/json; charset=utf-8",
    },
  ];
  const keys = await uploadR2Objects(sender, config.bucket, objects);
  return { book: pkg.book, keys };
}
