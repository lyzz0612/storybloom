import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import type { R2Config } from "@/lib/storage/r2-config";

export interface R2UploadObject {
  key: string;
  body: Uint8Array;
  contentType: string;
}

export type R2Sender = (input: {
  bucket: string;
  key: string;
  body: Uint8Array;
  contentType: string;
}) => Promise<unknown>;

export class R2UploadError extends Error {
  readonly code = "R2_UPLOAD_FAILED";
  readonly status = 502;

  constructor(message: string, readonly objectKey?: string) {
    super(message);
    this.name = "R2UploadError";
  }
}

export function createR2Sender(config: R2Config): R2Sender {
  const client = new S3Client({
    region: "auto",
    endpoint: config.endpoint,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
  });
  return async ({ bucket, key, body, contentType }) => {
    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
      }),
    );
  };
}

export function joinR2Key(directory: string, ...parts: string[]) {
  return [directory, ...parts].filter(Boolean).join("/");
}

/**
 * Uploads are deliberately serial. book.json is the commit marker: if either
 * earlier object fails, it must not be written. R2 has no multi-object
 * transaction, so a later retry simply overwrites the same keys.
 */
export async function uploadR2Objects(
  sender: R2Sender,
  bucket: string,
  objects: R2UploadObject[],
) {
  const keys: string[] = [];
  for (const object of objects) {
    try {
      await sender({ bucket, ...object });
    } catch (error) {
      const reason = error instanceof Error ? error.message : "未知错误";
      throw new R2UploadError(`上传 ${object.key} 到 R2 失败：${reason}`, object.key);
    }
    keys.push(object.key);
  }
  return keys;
}
