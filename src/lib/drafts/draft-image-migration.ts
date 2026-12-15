import "server-only";

import sharp from "sharp";
import { getDatabase } from "@/lib/db/sqlite";
import { buildMediaUrl, writeMediaObject } from "@/lib/media/media-store";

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
 * SQLite) into the per-draft media directory. Revisions keep their own files
 * so history images stay valid after regenerating a page.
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

  const revisions = db.prepare(`SELECT r.draft_id AS draftId, r.revision AS revision,
      r.pages_snapshot AS pages, d.user_id AS userId
    FROM draft_revisions r JOIN drafts d ON d.id = r.draft_id
    WHERE r.pages_snapshot LIKE '%data:image/%'`).all() as Array<{
    draftId: string;
    revision: number;
    pages: string;
    userId: string;
  }>;
  for (const row of revisions) {
    const pages = JSON.parse(row.pages) as Array<{ id?: string; imageUrl?: string }>;
    let changed = false;
    for (const [index, page] of pages.entries()) {
      if (!page.imageUrl?.startsWith("data:image/")) continue;
      const bytes = await decodeDataUri(page.imageUrl);
      if (!bytes) continue;
      const pageKey = page.id || `page-${index}`;
      const path = `${row.userId}/${row.draftId}/${pageKey}-r${row.revision}.webp`;
      await writeMediaObject({ bucket: DRAFT_IMAGE_BUCKET, path, data: bytes, contentType: "image/webp" });
      page.imageUrl = buildMediaUrl(DRAFT_IMAGE_BUCKET, path);
      changed = true;
    }
    if (changed) {
      db.prepare("UPDATE draft_revisions SET pages_snapshot = ? WHERE draft_id = ? AND revision = ?")
        .run(JSON.stringify(pages), row.draftId, row.revision);
    }
  }
  return pages.length + revisions.length;
}
