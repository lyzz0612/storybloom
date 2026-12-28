import "server-only";

import fs from "node:fs/promises";
import path from "node:path";

import { getMediaRoot } from "@/lib/runtime/paths";

/**
 * Local media storage replacing Supabase Storage object buckets.
 *
 * Layout: `<mediaRoot>/<bucket>/<path>`, where `path` keeps the historical
 * `{userId}/{storyId}/page-01.webp` shape so existing manifests stay valid.
 *
 * Every public entry point resolves the final filesystem path through
 * `resolveMediaPath`, which refuses absolute paths, `..` segments and anything
 * that would land outside the media root.
 */
export type MediaBucket =
  | "books"
  | "drafts"
  | "story-archive"
  | "growth-record-photos"
  | "inspiration-photos"
  | "family-photos"
  | "character-references"
  | "family-voice-samples"
  | "story-audio";

const BUCKET_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MAX_MEDIA_PATH_LENGTH = 1024;

export class MediaPathError extends Error {
  readonly code = "MEDIA_PATH_REJECTED";

  constructor(message: string) {
    super(message);
    this.name = "MediaPathError";
  }
}

export function assertMediaBucket(bucket: string): MediaBucket {
  if (!BUCKET_PATTERN.test(bucket)) {
    throw new MediaPathError(`Invalid media bucket: ${bucket}`);
  }
  return bucket as MediaBucket;
}

function normalizeMediaPath(storagePath: string) {
  const normalized = storagePath.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!normalized || normalized.length > MAX_MEDIA_PATH_LENGTH) {
    throw new MediaPathError("Media path is empty or too long.");
  }
  if (normalized.includes("\0")) {
    throw new MediaPathError("Media path contains a null byte.");
  }
  const segments = normalized.split("/");
  if (segments.some((segment) => segment === ".." || segment === "." || segment === "")) {
    throw new MediaPathError(`Media path is not allowed: ${storagePath}`);
  }
  if (path.isAbsolute(normalized) || /^[a-zA-Z]:/.test(normalized)) {
    throw new MediaPathError(`Media path must be relative: ${storagePath}`);
  }
  return normalized;
}

export function resolveMediaPath(bucket: string, storagePath: string) {
  const safeBucket = assertMediaBucket(bucket);
  const safePath = normalizeMediaPath(storagePath);
  const mediaRoot = getMediaRoot();
  const resolved = path.resolve(mediaRoot, safeBucket, safePath);
  if (resolved !== mediaRoot && !resolved.startsWith(mediaRoot + path.sep)) {
    throw new MediaPathError(`Media path escapes the media root: ${storagePath}`);
  }
  return { absolutePath: resolved, relativePath: `${safeBucket}/${safePath}` };
}

export async function writeMediaObject(input: {
  bucket: string;
  path: string;
  data: Buffer | Uint8Array;
  contentType?: string;
}) {
  const { absolutePath, relativePath } = resolveMediaPath(input.bucket, input.path);
  await fs.mkdir(path.dirname(absolutePath), { recursive: true, mode: 0o700 });
  // Write to a temporary sibling then rename so a crash never leaves a partial
  // object that later reads would treat as complete.
  const tempPath = `${absolutePath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tempPath, input.data, { mode: 0o600 });
  await fs.rename(tempPath, absolutePath);
  return {
    path: input.path,
    relativePath,
    contentType: input.contentType || guessContentType(relativePath),
    byteSize: input.data.byteLength,
  };
}

export async function readMediaObject(bucket: string, storagePath: string) {
  const { absolutePath, relativePath } = resolveMediaPath(bucket, storagePath);
  try {
    const data = await fs.readFile(absolutePath);
    return {
      data,
      relativePath,
      contentType: guessContentType(relativePath),
      byteSize: data.byteLength,
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export async function removeMediaObjects(bucket: string, storagePaths: string[]) {
  const unique = Array.from(new Set(storagePaths.filter(Boolean)));
  let removed = 0;
  for (const storagePath of unique) {
    const { absolutePath } = resolveMediaPath(bucket, storagePath);
    try {
      await fs.rm(absolutePath, { force: true });
      removed += 1;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return removed;
}

export async function listMediaObjects(bucket: string, prefix = "") {
  const safeBucket = assertMediaBucket(bucket);
  const mediaRoot = getMediaRoot();
  const base = path.resolve(mediaRoot, safeBucket);
  const normalizedPrefix = prefix ? normalizeMediaPath(prefix) : "";
  const start = normalizedPrefix ? path.resolve(base, normalizedPrefix) : base;
  if (start !== base && !start.startsWith(base + path.sep)) {
    throw new MediaPathError(`Media prefix escapes the bucket: ${prefix}`);
  }

  const entries: Array<{ path: string; name: string; size: number; mtime: number }> = [];

  async function walk(directory: string) {
    let items;
    try {
      items = await fs.readdir(directory, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    for (const item of items) {
      const absolute = path.join(directory, item.name);
      if (item.isDirectory()) {
        await walk(absolute);
        continue;
      }
      const stat = await fs.stat(absolute);
      entries.push({
        path: path.relative(base, absolute).split(path.sep).join("/"),
        name: item.name,
        size: stat.size,
        // Wall-clock modification time, used to age out unreferenced files.
        mtime: stat.mtimeMs,
      });
    }
  }

  await walk(start);
  return entries;
}

/** Removes a whole directory under a bucket, e.g. every file of one story. */
export async function removeMediaDirectory(bucket: string, prefix: string) {
  const { absolutePath } = resolveMediaPath(bucket, prefix);
  await fs.rm(absolutePath, { recursive: true, force: true });
}

/** Browser-facing URL for a stored object; served by the authenticated media route. */
export function buildMediaUrl(bucket: string, storagePath: string) {
  const safeBucket = assertMediaBucket(bucket);
  const safePath = normalizeMediaPath(storagePath);
  return `/api/media/${safeBucket}/${safePath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/")}`;
}

const CONTENT_TYPES: Record<string, string> = {
  webp: "image/webp",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  json: "application/json",
};

export function guessContentType(storagePath: string) {
  const extension = storagePath.split(".").pop()?.toLowerCase() || "";
  return CONTENT_TYPES[extension] || "application/octet-stream";
}
