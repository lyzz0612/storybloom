import "server-only";

import { getMediaOrphanGraceDays } from "@/lib/admin/app-settings";
import { getDatabase } from "@/lib/db/sqlite";
import { listMediaObjects, removeMediaObjects } from "@/lib/media/media-store";

const DRAFT_MEDIA_URL_PREFIX = "/api/media/drafts/";
const MEDIA_SWEEP_META_KEY = "media_orphan_sweep";
const DAY_MS = 24 * 60 * 60 * 1000;

export type MediaSweepResult = {
  scannedAt: string;
  retentionDays: number;
  scanned: number;
  candidates: number;
  deleted: number;
  failed: number;
};

export type MediaMaintenanceStatus = {
  retentionDays: number;
  lastSweep: MediaSweepResult | null;
};

function collectReferencedPaths() {
  const rows = getDatabase().prepare(
    "SELECT image_url AS imageUrl FROM draft_pages WHERE image_url IS NOT NULL",
  ).all() as Array<{ imageUrl: string }>;
  const references = new Set<string>();
  for (const row of rows) {
    if (!row.imageUrl.startsWith(DRAFT_MEDIA_URL_PREFIX)) continue;
    const encodedPath = row.imageUrl.slice(DRAFT_MEDIA_URL_PREFIX.length);
    try {
      const storagePath = encodedPath
        .split("/")
        .map((segment) => decodeURIComponent(segment))
        .join("/");
      if (storagePath) references.add(storagePath);
    } catch (error) {
      console.warn("[media-sweep] ignored malformed draft media URL", error);
    }
  }
  return references;
}

export function getMediaMaintenanceStatus(): MediaMaintenanceStatus {
  const row = getDatabase().prepare("SELECT value FROM meta WHERE key = ?")
    .get(MEDIA_SWEEP_META_KEY) as { value: string } | undefined;
  let lastSweep: MediaSweepResult | null = null;
  if (row) {
    try {
      lastSweep = JSON.parse(row.value) as MediaSweepResult;
    } catch {
      lastSweep = null;
    }
  }
  return { retentionDays: getMediaOrphanGraceDays(), lastSweep };
}

export async function sweepOrphanDraftMedia(now = Date.now()): Promise<MediaSweepResult> {
  const retentionDays = getMediaOrphanGraceDays();
  const references = collectReferencedPaths();
  const objects = await listMediaObjects("drafts");
  const cutoff = now - retentionDays * DAY_MS;
  const candidates = objects.filter((object) => !references.has(object.path) && object.mtime < cutoff);

  let deleted = 0;
  let failed = 0;
  for (const candidate of candidates) {
    try {
      deleted += await removeMediaObjects("drafts", [candidate.path]);
    } catch (error) {
      failed += 1;
      console.error(`[media-sweep] failed to remove drafts/${candidate.path}`, error);
    }
  }

  const result: MediaSweepResult = {
    scannedAt: new Date(now).toISOString(),
    retentionDays,
    scanned: objects.length,
    candidates: candidates.length,
    deleted,
    failed,
  };
  getDatabase().prepare(
    `INSERT INTO meta (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(MEDIA_SWEEP_META_KEY, JSON.stringify(result));
  return result;
}

export function startMediaSweepSchedule() {
  const run = () => {
    void sweepOrphanDraftMedia().catch((error) => {
      console.error("[media-sweep] scheduled sweep failed", error);
    });
  };
  run();
  const timer = setInterval(run, DAY_MS);
  timer.unref();
  return timer;
}
