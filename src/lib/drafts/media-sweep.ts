import "server-only";

import { getDatabase, nowIso } from "@/lib/db/sqlite";
import { listMediaObjects, removeMediaObjects } from "@/lib/media/media-store";

/**
 * Illustrations are regenerated often and each attempt writes its own file, so
 * without a sweep a draft keeps every picture it ever drew. A file is removed
 * only when no live page references it **and** it is older than the grace
 * period, which also protects the file of an attempt that has been written but
 * not yet committed (it is seconds old).
 *
 * Only the draft bucket is swept. Published books, story images and character
 * references have their own lifecycles.
 */
export const MEDIA_ORPHAN_GRACE_DAYS_KEY = "MEDIA_ORPHAN_GRACE_DAYS";
export const DEFAULT_MEDIA_ORPHAN_GRACE_DAYS = 2;
export const MEDIA_SWEEP_INTERVAL_MS = 24 * 60 * 60 * 1000;

const DRAFT_IMAGE_BUCKET = "drafts";
const DAY_MS = 24 * 60 * 60 * 1000;
const MEDIA_URL_PREFIX = `/api/media/${DRAFT_IMAGE_BUCKET}/`;

export function orphanGraceDays() {
  const raw = Number(process.env[MEDIA_ORPHAN_GRACE_DAYS_KEY]);
  if (!Number.isInteger(raw) || raw < 1 || raw > 90) return DEFAULT_MEDIA_ORPHAN_GRACE_DAYS;
  return raw;
}

/** `/api/media/drafts/alice/id/page.webp` → `alice/id/page.webp`. */
function storagePathOf(imageUrl: string) {
  if (!imageUrl.startsWith(MEDIA_URL_PREFIX)) return null;
  const encoded = imageUrl.slice(MEDIA_URL_PREFIX.length);
  try {
    return encoded.split("/").map(segment => decodeURIComponent(segment)).join("/");
  } catch {
    return null;
  }
}

function referencedPaths() {
  const rows = getDatabase().prepare("SELECT image_url AS imageUrl FROM draft_pages WHERE image_url IS NOT NULL")
    .all() as Array<{ imageUrl: string }>;
  const paths = new Set<string>();
  for (const row of rows) {
    const path = storagePathOf(row.imageUrl);
    if (path) paths.add(path);
  }
  return paths;
}

function recordSweep(removed: number, bytes: number) {
  const db = getDatabase();
  const write = db.prepare(`INSERT INTO meta (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value`);
  write.run("media_sweep_at", nowIso());
  write.run("media_sweep_removed", String(removed));
  write.run("media_sweep_bytes", String(bytes));
}

export type MediaSweepResult = { removed: number; bytes: number; graceDays: number };

export async function sweepOrphanDraftMedia(now = Date.now()): Promise<MediaSweepResult> {
  const graceDays = orphanGraceDays();
  const cutoff = now - graceDays * DAY_MS;
  const referenced = referencedPaths();
  const files = await listMediaObjects(DRAFT_IMAGE_BUCKET);
  const orphans = files.filter(file => !referenced.has(file.path) && file.mtime < cutoff);
  let removed = 0;
  let bytes = 0;
  for (const orphan of orphans) {
    try {
      removed += await removeMediaObjects(DRAFT_IMAGE_BUCKET, [orphan.path]);
      bytes += orphan.size;
    } catch (error) {
      // One stuck file must not stop the rest of the sweep.
      console.warn(`[media-sweep] 删除失败 ${orphan.path}:`, error instanceof Error ? error.message : error);
    }
  }
  recordSweep(removed, bytes);
  return { removed, bytes, graceDays };
}

export function lastMediaSweep() {
  const rows = new Map(
    (getDatabase().prepare("SELECT key, value FROM meta WHERE key LIKE 'media_sweep%'").all() as
      Array<{ key: string; value: string }>).map(row => [row.key, row.value]),
  );
  return {
    at: rows.get("media_sweep_at") ?? null,
    removed: Number(rows.get("media_sweep_removed") ?? 0),
    bytes: Number(rows.get("media_sweep_bytes") ?? 0),
  };
}
