import "server-only";

import sharp from "sharp";
import { getDatabase } from "@/lib/db/sqlite";
import { buildMediaUrl, writeMediaObject } from "@/lib/media/media-store";
import { stripPageImages } from "@/lib/drafts/draft-model";

const DRAFT_IMAGE_BUCKET = "drafts";
const DATA_IMAGE_URI = /^data:image\/[a-z0-9.+-]+;base64,(.+)$/i;

async function decodeDataUri(value: string) {
  const match = DATA_IMAGE_URI.exec(value);
  if (!match) return null;
  const bytes = Buffer.from(match[1], "base64");
  return sharp(bytes, { limitInputPixels: 30_000_000 })
    .rotate()
    .webp({ quality: 90 })
    .toBuffer();
}

/**
 * One-time, idempotent move of legacy draft images (base64 data URIs in
 * SQLite) into the per-draft media directory. Version snapshots predate the
 * rule that history holds no illustrations, so their image fields are stripped
 * instead of being copied into files.
 */
export async function migrateDraftImagesToFiles() {
  const db = getDatabase();
  const pages = db.prepare(`SELECT p.draft_id AS draftId, p.id AS pageId, p.image_url AS imageUrl, d.user_id AS userId
    FROM draft_pages p JOIN drafts d ON d.id = p.draft_id
    WHERE p.image_url LIKE 'data:image/%'`).all() as Array<{
    draftId: string;
    pageId: string;
    imageUrl: string;
    userId: string;
  }>;
  for (const row of pages) {
    const bytes = await decodeDataUri(row.imageUrl);
    if (!bytes) continue;
    const path = `${row.userId}/${row.draftId}/${row.pageId}-migrated.webp`;
    await writeMediaObject({ bucket: DRAFT_IMAGE_BUCKET, path, data: bytes, contentType: "image/webp" });
    db.prepare("UPDATE draft_pages SET image_url = ? WHERE draft_id = ? AND id = ?")
      .run(buildMediaUrl(DRAFT_IMAGE_BUCKET, path), row.draftId, row.pageId);
  }

  // Version snapshots no longer carry illustrations: strip them so history can
  // never resurrect a file that the media sweep has since deleted.
  const revisions = db.prepare(`SELECT r.draft_id AS draftId, r.revision AS revision,
      r.pages_snapshot AS pages
    FROM draft_revisions r WHERE r.pages_snapshot LIKE '%"imageUrl"%'`).all() as Array<{
    draftId: string;
    revision: number;
    pages: string;
  }>;
  for (const row of revisions) {
    const stripped = stripPageImages(JSON.parse(row.pages));
    db.prepare("UPDATE draft_revisions SET pages_snapshot = ? WHERE draft_id = ? AND revision = ?")
      .run(JSON.stringify(stripped), row.draftId, row.revision);
  }

  return pages.length + revisions.length;
}
