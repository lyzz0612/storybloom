import {
  DeleteObjectsCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import type { R2Config } from "@/lib/storage/r2-config";

export interface R2UploadObject {
  key: string;
  body: Uint8Array;
  contentType: string;
  /** Defaults to the bucket policy when omitted. */
  cacheControl?: string;
}

export type R2Sender = (input: {
  bucket: string;
  key: string;
  body: Uint8Array;
  contentType: string;
  cacheControl?: string;
}) => Promise<unknown>;

/** Lists every object key below one prefix (a single book folder). */
export type R2PrefixLister = (input: {
  bucket: string;
  prefix: string;
}) => Promise<string[]>;

export type R2KeyDeleter = (input: {
  bucket: string;
  keys: string[];
}) => Promise<unknown>;

export class R2UploadError extends Error {
  readonly code = "R2_UPLOAD_FAILED";
  readonly status = 502;

  constructor(message: string, readonly objectKey?: string) {
    super(message);
    this.name = "R2UploadError";
  }
}

export class R2DeleteError extends Error {
  readonly code = "R2_DELETE_FAILED";
  readonly status = 502;

  constructor(message: string, readonly prefix?: string) {
    super(message);
    this.name = "R2DeleteError";
  }
}

function createR2Client(config: R2Config) {
  return new S3Client({
    region: "auto",
    endpoint: config.endpoint,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
  });
}

export function createR2Sender(config: R2Config): R2Sender {
  const client = createR2Client(config);
  return async ({ bucket, key, body, contentType, cacheControl }) => {
    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        ...(cacheControl ? { CacheControl: cacheControl } : {}),
      }),
    );
  };
}

export function createR2PrefixLister(config: R2Config): R2PrefixLister {
  const client = createR2Client(config);
  return async ({ bucket, prefix }) => {
    const keys: string[] = [];
    let token: string | undefined;
    do {
      const page = await client.send(
        new ListObjectsV2Command({
          Bucket: bucket,
          Prefix: prefix,
          ContinuationToken: token,
        }),
      );
      for (const item of page.Contents ?? []) {
        if (item.Key) keys.push(item.Key);
      }
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    return keys;
  };
}

export function createR2KeyDeleter(config: R2Config): R2KeyDeleter {
  const client = createR2Client(config);
  return async ({ bucket, keys }) => {
    // S3/R2 accepts at most 1000 keys per batch request.
    for (let index = 0; index < keys.length; index += 1000) {
      await client.send(
        new DeleteObjectsCommand({
          Bucket: bucket,
          Delete: {
            Objects: keys.slice(index, index + 1000).map((Key) => ({ Key })),
            Quiet: true,
          },
        }),
      );
    }
  };
}

export function joinR2Key(directory: string, ...parts: string[]) {
  return [directory, ...parts].filter(Boolean).join("/");
}

/**
 * Deletes every object strictly below `prefix`, which is always one book's own
 * folder. The reader index and other books can never match: they live outside
 * that folder, and `index.json` is skipped defensively.
 */
export async function deleteR2Prefix(
  lister: R2PrefixLister,
  deleter: R2KeyDeleter,
  input: { bucket: string; prefix: string },
) {
  const prefix = input.prefix.endsWith("/") ? input.prefix : `${input.prefix}/`;
  let listed: string[];
  try {
    listed = await lister({ bucket: input.bucket, prefix });
  } catch (error) {
    throw new R2DeleteError(
      `读取 R2 目录 ${prefix} 失败：${reasonOf(error)}`,
      prefix,
    );
  }

  const keys = listed.filter(
    (key) =>
      key.startsWith(prefix) &&
      key.length > prefix.length &&
      !key.endsWith("/index.json") &&
      key !== "index.json",
  );
  if (!keys.length) return [];

  try {
    await deleter({ bucket: input.bucket, keys });
  } catch (error) {
    throw new R2DeleteError(
      `删除 R2 目录 ${prefix} 中的旧对象失败：${reasonOf(error)}`,
      prefix,
    );
  }
  return keys;
}

function reasonOf(error: unknown) {
  return error instanceof Error ? error.message : "未知错误";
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
