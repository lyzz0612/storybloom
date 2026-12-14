import "server-only";

import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { getDatabase, nowIso, withTransaction } from "@/lib/db/sqlite";
import {
  buildMediaUrl, removeMediaDirectory, removeMediaObjects, writeMediaObject,
} from "@/lib/media/media-store";
import { inspirationSchema, type Inspiration, type InspirationInput } from "./inspiration-model";

const bucket = "inspiration-photos";
const select = `SELECT id, child_name AS childName, child_key AS childKey,
  occurred_on AS occurredOn, statement, note, facts, allowed_imaginations AS allowedImaginations,
  reading_stage AS readingStage, created_at AS createdAt, updated_at AS updatedAt
  FROM inspirations WHERE user_id = ?`;

export class InspirationError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

type Row = Omit<Inspiration, "photos">;
type PhotoRow = { id: string; name: string; path: string };

function readPhotos(id: string) {
  return getDatabase().prepare(`SELECT id, name, rel_path AS path FROM inspiration_photos
    WHERE inspiration_id = ? ORDER BY position`).all(id) as PhotoRow[];
}

function withPhotos(row: Row): Inspiration {
  const photos = readPhotos(row.id).map(({ id, name, path }) => ({ id, name, url: buildMediaUrl(bucket, path) }));
  return { ...row, photos };
}

export function listInspirations(userId: string) {
  const rows = getDatabase().prepare(`${select} ORDER BY occurred_on DESC, updated_at DESC, rowid DESC`)
    .all(userId) as Row[];
  return rows.map(withPhotos);
}

export function getInspiration(userId: string, id: string) {
  const row = getDatabase().prepare(`${select} AND id = ?`).get(userId, id) as Row | undefined;
  return row ? withPhotos(row) : null;
}

async function encodePhoto(dataUrl: string) {
  const bytes = Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64");
  try {
    const image = sharp(bytes, { limitInputPixels: 32_000_000 });
    const { format } = await image.metadata();
    if (format === "png" || format === "jpeg" || format === "webp") {
      return await image.rotate().resize(2048, 2048, { fit: "inside", withoutEnlargement: true }).webp().toBuffer();
    }
  } catch {
    // The data URL's declared MIME type is not sufficient to trust the bytes.
  }
  throw new InspirationError("照片无法读取，请上传有效的 PNG、JPEG 或 WebP 图片。");
}

async function save(userId: string, input: InspirationInput, existing?: Inspiration) {
  const fields = inspirationSchema.parse(input);
  const id = existing?.id ?? randomUUID();
  const unused = new Map(existing ? readPhotos(id).map(row => [row.id, row]) : []);
  const photos: PhotoRow[] = [];
  const written: string[] = [];
  try {
    for (const photo of fields.photos) {
      if ("id" in photo) {
        const row = unused.get(photo.id);
        if (!row) throw new InspirationError("只能保留本条灵感已有的照片，且不能重复。");
        photos.push(row);
        unused.delete(photo.id);
      } else {
        const photoId = randomUUID();
        const path = `${userId}/${id}/${photoId}.webp`;
        const data = await encodePhoto(photo.dataUrl);
        await writeMediaObject({ bucket, path, data });
        written.push(path);
        photos.push({ id: photoId, path, name: photo.name || "现场照片" });
      }
    }
    withTransaction(db => {
      // Uploads yield to other requests; never resurrect a deleted record or stale photos.
      if (existing && getInspiration(userId, id)?.updatedAt !== existing.updatedAt) {
        throw new InspirationError("灵感已变更，请刷新后重试。", 409);
      }
      const updatedAt = existing
        ? new Date(Math.max(Date.now(), Date.parse(existing.updatedAt) + 1)).toISOString()
        : nowIso();
      const values = [fields.childName, fields.childKey ?? fields.childName, fields.occurredOn,
        fields.statement, fields.note, fields.facts, fields.allowedImaginations, fields.readingStage, updatedAt];
      if (existing) {
        db.prepare(`UPDATE inspirations SET child_name=?, child_key=?, occurred_on=?, statement=?, note=?,
          facts=?, allowed_imaginations=?, reading_stage=?, updated_at=? WHERE user_id=? AND id=?`)
          .run(...values, userId, id);
        db.prepare("DELETE FROM inspiration_photos WHERE inspiration_id = ?").run(id);
      } else {
        db.prepare(`INSERT INTO inspirations (child_name, child_key, occurred_on, statement, note,
          facts, allowed_imaginations, reading_stage, updated_at, user_id, id, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(...values, userId, id, updatedAt);
      }
      const insert = db.prepare(`INSERT INTO inspiration_photos (id, inspiration_id, rel_path, name, position)
        VALUES (?, ?, ?, ?, ?)`);
      photos.forEach((row, position) => insert.run(row.id, id, row.path, row.name, position));
    });
  } catch (error) {
    await removeMediaObjects(bucket, written);
    throw error;
  }
  const saved = getInspiration(userId, id)!;
  await removeMediaObjects(bucket, Array.from(unused.values(), row => row.path));
  return saved;
}

export function createInspiration(userId: string, input: InspirationInput) {
  return save(userId, input);
}

export async function updateInspiration(userId: string, id: string, input: Partial<InspirationInput>) {
  const existing = getInspiration(userId, id);
  if (!existing) return null;
  const patch = inspirationSchema.partial().parse(input);
  const childKey = patch.childKey ?? (patch.childName && existing.childKey === existing.childName
    ? patch.childName : existing.childKey);
  return save(userId, { ...existing, ...patch, childKey }, existing);
}

export async function deleteInspiration(userId: string, id: string) {
  if (!getInspiration(userId, id)) return false;
  await removeMediaDirectory(bucket, `${userId}/${id}`);
  getDatabase().prepare("DELETE FROM inspirations WHERE user_id = ? AND id = ?").run(userId, id);
  return true;
}
