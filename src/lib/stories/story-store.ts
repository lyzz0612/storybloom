import "server-only";

import crypto from "node:crypto";
import sharp from "sharp";
import type { StoryHistoryStatus } from "@/lib/client-history";
import { getDatabase, nowIso, withTransaction } from "@/lib/db/sqlite";
import {
  buildMediaUrl,
  listMediaObjects,
  removeMediaDirectory,
  removeMediaObjects,
  writeMediaObject,
} from "@/lib/media/media-store";
import {
  fromPersistedStorySnapshot,
  isPersistedStoragePath,
  toPersistedStorySnapshot,
  type PersistedStorySnapshot,
} from "@/lib/persistence/story-snapshot";
import type { GenerateResponse, StoryPage } from "@/types";

/**
 * Server-side book shelf backed by SQLite (`stories` / `story_assets`) and the
 * local media tree (`<media>/story-archive/<userId>/<storyRowId>/page-NN.webp`).
 * Every function takes the owner's user id; rows of other users are invisible.
 */

const STORY_BUCKET = "story-archive";
const MAX_TITLE_LENGTH = 120;
const MAX_SOURCE_IMAGE_BYTES = 16 * 1024 * 1024;
const WEBP_MAX_DIMENSION = 2048;
const WEBP_QUALITY = 88;
const MEDIA_URL_PREFIX = `/api/media/${STORY_BUCKET}/`;

export type StoredStory = {
  id: string;
  storyId: string;
  clientStoryId: string;
  result: GenerateResponse;
  status: StoryHistoryStatus;
  imageProgress: { complete: number; total: number };
  createdAt: string;
  updatedAt: string;
};

export type SaveStoryInput = {
  result: GenerateResponse;
  status?: StoryHistoryStatus;
};

/** Resolves a temporary generation asset the caller is allowed to read. */
export type TemporaryAssetReader = (
  assetId: string,
) => Promise<{ bytes: Buffer; contentType: string } | null>;

export class StoryStoreError extends Error {
  constructor(
    readonly code:
      | "STORY_NOT_FOUND"
      | "STORY_TITLE_INVALID"
      | "STORY_INPUT_INVALID",
    message: string,
  ) {
    super(message);
    this.name = "StoryStoreError";
  }
}

type StoryRow = {
  id: string;
  user_id: string;
  client_story_id: string;
  title: string;
  story_snapshot: string;
  status: StoryHistoryStatus;
  created_at: string;
  updated_at: string;
};

function storyDirectory(userId: string, storyRowId: string) {
  return `${userId}/${storyRowId}`;
}

function pageStoragePath(userId: string, storyRowId: string, page: number) {
  return `${storyDirectory(userId, storyRowId)}/page-${String(page).padStart(2, "0")}.webp`;
}

function isOwnedStoragePath(path: string, userId: string, storyRowId: string) {
  return (
    isPersistedStoragePath(path) &&
    path.startsWith(`${storyDirectory(userId, storyRowId)}/`)
  );
}

function getStoryStatus(result: GenerateResponse): StoryHistoryStatus {
  if (result.pages.some((page) => page.imageStatus === "failed")) return "failed";
  if (
    result.pages.length > 0 &&
    result.pages.every((page) => page.imageStatus === "complete")
  ) {
    return "complete";
  }
  return "generating";
}

function getStoryCompleteness(result: GenerateResponse) {
  const textFields = result.pages.reduce(
    (total, page) =>
      total +
      Number(page.zhText.trim().length > 0) +
      Number(page.enText.trim().length > 0),
    0,
  );
  const completedImages = result.pages.filter(
    (page) => page.imageStatus === "complete" || Boolean(page.imageUrl),
  ).length;
  return [result.pages.length, textFields, completedImages, result.totalPages];
}

/** A finished book is never replaced by a less complete save of the same story. */
function shouldKeepExistingStory(existing: StoryRow, input: SaveStoryInput) {
  const nextStatus = input.status || getStoryStatus(input.result);
  if (existing.status === "complete" && nextStatus !== "complete") return true;
  const left = getStoryCompleteness(input.result);
  const right = getStoryCompleteness(parseSnapshot(existing));
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return left[index] < right[index];
  }
  return false;
}

function parseSnapshot(row: StoryRow) {
  return fromPersistedStorySnapshot(
    JSON.parse(row.story_snapshot) as PersistedStorySnapshot,
  );
}

function hydrate(row: StoryRow): StoredStory {
  const result = parseSnapshot(row);
  const pages = result.pages.map((page) => ({
    ...page,
    imageUrl:
      page.imageUrl && isOwnedStoragePath(page.imageUrl, row.user_id, row.id)
        ? buildMediaUrl(STORY_BUCKET, page.imageUrl)
        : undefined,
  }));
  return {
    id: row.id,
    storyId: row.client_story_id,
    clientStoryId: row.client_story_id,
    result: { ...result, pages },
    status: row.status,
    imageProgress: {
      complete: pages.filter((page) => page.imageStatus === "complete").length,
      total: pages.length,
    },
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function selectRowById(userId: string, id: string) {
  return getDatabase()
    .prepare("SELECT * FROM stories WHERE user_id = ? AND id = ?")
    .get(userId, id) as StoryRow | undefined;
}

function selectRowByClientId(userId: string, clientStoryId: string) {
  return getDatabase()
    .prepare("SELECT * FROM stories WHERE user_id = ? AND client_story_id = ?")
    .get(userId, clientStoryId) as StoryRow | undefined;
}

function decodeDataUri(source: string) {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/i.exec(
    source,
  );
  return match ? Buffer.from(match[2], "base64") : null;
}

async function toWebp(bytes: Buffer) {
  return sharp(bytes, { limitInputPixels: 30_000_000 })
    .rotate()
    .resize({
      width: WEBP_MAX_DIMENSION,
      height: WEBP_MAX_DIMENSION,
      fit: "inside",
      withoutEnlargement: true,
    })
    .webp({ quality: WEBP_QUALITY })
    .toBuffer();
}

type IngestedPage = {
  page: StoryPage;
  asset?: { storagePath: string; byteSize: number | null };
};

/**
 * Turns whatever the browser holds for a page image into an owned archive file.
 * Accepted sources: an existing archive URL/path of this story, a temporary
 * `/api/story-assets/<id>` URL readable by the caller, or a raster data URI.
 * Anything else (demo SVG, foreign URLs) is dropped and the page goes back to
 * pending, as the previous cloud archive did.
 */
async function ingestPage(
  page: StoryPage,
  userId: string,
  storyRowId: string,
  readTemporaryAsset: TemporaryAssetReader,
): Promise<IngestedPage> {
  const source = page.imageUrl?.trim();
  const dropped: IngestedPage = {
    page: {
      ...page,
      imageUrl: undefined,
      imageStatus: page.imageStatus === "complete" ? "pending" : page.imageStatus,
    },
  };
  if (!source) return { page };

  const archivePath = source.startsWith(MEDIA_URL_PREFIX)
    ? decodeURIComponent(source.slice(MEDIA_URL_PREFIX.length))
    : source;
  if (isOwnedStoragePath(archivePath, userId, storyRowId)) {
    return {
      page: { ...page, imageUrl: archivePath },
      asset: { storagePath: archivePath, byteSize: null },
    };
  }

  let bytes: Buffer | null = null;
  const temporaryMatch = /^\/api\/story-assets\/([A-Za-z0-9_-]{32})$/.exec(source);
  if (temporaryMatch) {
    bytes = (await readTemporaryAsset(temporaryMatch[1]))?.bytes ?? null;
  } else if (source.startsWith("data:")) {
    bytes = decodeDataUri(source);
  }
  if (!bytes || bytes.length === 0 || bytes.length > MAX_SOURCE_IMAGE_BYTES) {
    return dropped;
  }

  const webp = await toWebp(bytes);
  const storagePath = pageStoragePath(userId, storyRowId, page.page);
  await writeMediaObject({
    bucket: STORY_BUCKET,
    path: storagePath,
    data: webp,
    contentType: "image/webp",
  });
  return {
    page: { ...page, imageUrl: storagePath },
    asset: { storagePath, byteSize: webp.byteLength },
  };
}

function validateResult(result: GenerateResponse) {
  if (
    !result ||
    typeof result.storyId !== "string" ||
    !/^[A-Za-z0-9_-]{1,80}$/.test(result.storyId) ||
    !Array.isArray(result.pages) ||
    typeof result.coverTitle !== "string"
  ) {
    throw new StoryStoreError("STORY_INPUT_INVALID", "绘本数据不完整，无法保存。");
  }
}

export function listStories(userId: string) {
  const rows = getDatabase()
    .prepare("SELECT * FROM stories WHERE user_id = ? ORDER BY updated_at DESC")
    .all(userId) as StoryRow[];
  return rows.map(hydrate);
}

export function getStory(userId: string, id: string) {
  const row = selectRowById(userId, id);
  return row ? hydrate(row) : null;
}

export async function saveStory(
  userId: string,
  input: SaveStoryInput,
  readTemporaryAsset: TemporaryAssetReader,
): Promise<StoredStory> {
  validateResult(input.result);
  const existing = selectRowByClientId(userId, input.result.storyId);
  if (existing && shouldKeepExistingStory(existing, input)) {
    return hydrate(existing);
  }

  const storyRowId = existing?.id || crypto.randomUUID();
  const ingested: IngestedPage[] = [];
  for (const page of input.result.pages) {
    ingested.push(await ingestPage(page, userId, storyRowId, readTemporaryAsset));
  }
  const archivedResult: GenerateResponse = {
    ...input.result,
    pages: ingested.map((item) => item.page),
  };
  const keepPaths = new Set(
    ingested.flatMap((item) => (item.asset ? [item.asset.storagePath] : [])),
  );
  const now = nowIso();
  const status = input.status || getStoryStatus(archivedResult);

  withTransaction((db) => {
    db.prepare(
      `INSERT INTO stories (id, user_id, client_story_id, title, story_snapshot, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title,
         story_snapshot = excluded.story_snapshot,
         status = excluded.status,
         updated_at = excluded.updated_at`,
    ).run(
      storyRowId,
      userId,
      input.result.storyId,
      input.result.coverTitle.slice(0, MAX_TITLE_LENGTH),
      JSON.stringify(toPersistedStorySnapshot(archivedResult)),
      status,
      existing?.created_at || now,
      now,
    );
    db.prepare("DELETE FROM story_assets WHERE story_id = ?").run(storyRowId);
    const insertAsset = db.prepare(
      `INSERT INTO story_assets (story_id, asset_key, rel_path, mime_type, byte_size, created_at)
       VALUES (?, ?, ?, 'image/webp', ?, ?)`,
    );
    for (const item of ingested) {
      if (!item.asset) continue;
      insertAsset.run(
        storyRowId,
        `page-${String(item.page.page).padStart(2, "0")}`,
        item.asset.storagePath,
        item.asset.byteSize,
        now,
      );
    }
  });

  // Files of pages that no longer reference an image are removed after the
  // row is committed, so a failure here only leaves unreferenced bytes.
  const stale = (
    await listMediaObjects(STORY_BUCKET, storyDirectory(userId, storyRowId))
  )
    .map((entry) => entry.path)
    .filter((path) => !keepPaths.has(path));
  if (stale.length > 0) await removeMediaObjects(STORY_BUCKET, stale);

  return hydrate(selectRowById(userId, storyRowId)!);
}

export function renameStory(userId: string, id: string, title: string) {
  const normalized = title.trim();
  if (!normalized || normalized.length > MAX_TITLE_LENGTH) {
    throw new StoryStoreError("STORY_TITLE_INVALID", "书名需为 1–120 个字符。");
  }
  return withTransaction((db) => {
    const row = db
      .prepare("SELECT * FROM stories WHERE user_id = ? AND id = ?")
      .get(userId, id) as StoryRow | undefined;
    if (!row) throw new StoryStoreError("STORY_NOT_FOUND", "没有找到这本绘本。");
    const snapshot = JSON.parse(row.story_snapshot) as PersistedStorySnapshot;
    const now = nowIso();
    db.prepare(
      "UPDATE stories SET title = ?, story_snapshot = ?, updated_at = ? WHERE id = ?",
    ).run(normalized, JSON.stringify({ ...snapshot, coverTitle: normalized }), now, id);
    return hydrate({
      ...row,
      title: normalized,
      story_snapshot: JSON.stringify({ ...snapshot, coverTitle: normalized }),
      updated_at: now,
    });
  });
}

/**
 * Deletes media first, then the row. If the row deletion fails the call can be
 * retried; there is never a row pointing at already-deleted files plus a
 * second copy of files nobody can reach.
 */
export async function removeStory(userId: string, id: string) {
  const row = selectRowById(userId, id);
  if (!row) return false;
  await removeMediaDirectory(STORY_BUCKET, storyDirectory(userId, id));
  getDatabase()
    .prepare("DELETE FROM stories WHERE user_id = ? AND id = ?")
    .run(userId, id);
  return true;
}