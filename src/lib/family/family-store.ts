import "server-only";

import crypto from "node:crypto";
import { getDatabase, nowIso, withTransaction } from "@/lib/db/sqlite";
import {
  buildMediaUrl,
  removeMediaDirectory,
  removeMediaObjects,
  writeMediaObject,
} from "@/lib/media/media-store";

/**
 * Family characters on SQLite + local media (`family-photos/<userId>/<id>/…`).
 * Column names follow the hosted Postgres table so the family UI keeps its
 * row shape; `profile_id` is the user id (one family per account).
 */
export const FAMILY_PHOTO_BUCKET = "family-photos";

export type FamilyCharacterRow = {
  id: string;
  user_id: string;
  profile_id: string;
  display_name: string;
  relationship: string;
  kind: "person" | "pet";
  description: string;
  source_photo_path: string | null;
  canonical_photo_path: string | null;
  source_crop: unknown;
  canonical_crop: unknown;
  cartoonize: boolean;
  canonical_generation_count: number;
  status: string;
  error_message: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
};

type StoredRow = Omit<FamilyCharacterRow, "profile_id" | "cartoonize" | "source_crop" | "canonical_crop"> & {
  cartoonize: number;
  source_crop: string | null;
  canonical_crop: string | null;
};

export class FamilyStoreError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "FamilyStoreError";
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const STATUSES = new Set(["draft", "source_uploaded", "processing", "ready", "failed"]);
const PHOTO_TYPES: Record<string, string> = {
  "image/webp": "webp",
  "image/jpeg": "jpg",
  "image/png": "png",
};
const MAX_PHOTO_BYTES = 8 * 1024 * 1024;

function parseJson(value: string | null) {
  if (!value) return null;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

function hydrate(row: StoredRow): FamilyCharacterRow {
  return {
    ...row,
    profile_id: row.user_id,
    cartoonize: Boolean(row.cartoonize),
    source_crop: parseJson(row.source_crop),
    canonical_crop: parseJson(row.canonical_crop),
  };
}

function ownedPath(userId: string, id: string, path: string | null | undefined) {
  if (!path) return null;
  if (!path.startsWith(`${userId}/${id}/`) || path.includes("..")) {
    throw new FamilyStoreError(400, "照片路径无效。");
  }
  return path;
}

export function listFamilyCharacters(userId: string) {
  return (
    getDatabase()
      .prepare("SELECT * FROM family_characters WHERE user_id = ? ORDER BY sort_order, created_at")
      .all(userId) as StoredRow[]
  ).map(hydrate);
}

export function getFamilyCharacter(userId: string, id: string) {
  const row = getDatabase()
    .prepare("SELECT * FROM family_characters WHERE user_id = ? AND id = ?")
    .get(userId, id) as StoredRow | undefined;
  return row ? hydrate(row) : null;
}

export function countFamilyCharacters(userId: string) {
  return (
    getDatabase()
      .prepare("SELECT COUNT(*) AS count FROM family_characters WHERE user_id = ?")
      .get(userId) as { count: number }
  ).count;
}

export type FamilyCharacterInput = {
  id: string;
  display_name: string;
  relationship: string;
  kind: "person" | "pet";
  description?: string;
  source_photo_path?: string | null;
  canonical_photo_path?: string | null;
  source_crop?: unknown;
  canonical_crop?: unknown;
  cartoonize?: boolean;
  status?: string;
  sort_order?: number;
};

export function upsertFamilyCharacter(userId: string, input: FamilyCharacterInput) {
  if (!UUID.test(input.id)) throw new FamilyStoreError(400, "角色编号无效。");
  const name = input.display_name?.trim();
  if (!name || name.length > 40) throw new FamilyStoreError(400, "角色名称需为 1–40 个字。");
  const relationship = input.relationship?.trim().slice(0, 20) || "";
  if (!relationship) throw new FamilyStoreError(400, "请选择角色关系。");
  const kind = input.kind === "pet" ? "pet" : "person";
  const status = input.status && STATUSES.has(input.status) ? input.status : "draft";
  const now = nowIso();
  return withTransaction((db) => {
    const existing = db
      .prepare("SELECT user_id, created_at, canonical_generation_count FROM family_characters WHERE id = ?")
      .get(input.id) as { user_id: string; created_at: string; canonical_generation_count: number } | undefined;
    if (existing && existing.user_id !== userId) {
      throw new FamilyStoreError(404, "没有找到这个家庭角色。");
    }
    db.prepare(
      `INSERT INTO family_characters (
         id, user_id, display_name, relationship, kind, description,
         source_photo_path, canonical_photo_path, source_crop, canonical_crop,
         cartoonize, canonical_generation_count, status, error_message, sort_order,
         created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         display_name = excluded.display_name,
         relationship = excluded.relationship,
         kind = excluded.kind,
         description = excluded.description,
         source_photo_path = excluded.source_photo_path,
         canonical_photo_path = excluded.canonical_photo_path,
         source_crop = excluded.source_crop,
         canonical_crop = excluded.canonical_crop,
         cartoonize = excluded.cartoonize,
         status = excluded.status,
         error_message = NULL,
         sort_order = excluded.sort_order,
         updated_at = excluded.updated_at`,
    ).run(
      input.id,
      userId,
      name,
      relationship,
      kind,
      (input.description || "").trim().slice(0, 500),
      ownedPath(userId, input.id, input.source_photo_path),
      ownedPath(userId, input.id, input.canonical_photo_path),
      input.source_crop === undefined ? null : JSON.stringify(input.source_crop),
      input.canonical_crop === undefined ? null : JSON.stringify(input.canonical_crop),
      input.cartoonize === false ? 0 : 1,
      existing?.canonical_generation_count ?? 0,
      status,
      Number.isInteger(input.sort_order) ? input.sort_order : 0,
      existing?.created_at || now,
      now,
    );
    return hydrate(
      db.prepare("SELECT * FROM family_characters WHERE id = ?").get(input.id) as StoredRow,
    );
  });
}

const PATCHABLE = new Set(["source_crop", "canonical_crop"]);

export function patchFamilyCharacter(userId: string, id: string, patch: Record<string, unknown>) {
  const entries = Object.entries(patch).filter(([key]) => PATCHABLE.has(key));
  if (entries.length === 0) throw new FamilyStoreError(400, "没有可更新的字段。");
  return withTransaction((db) => {
    for (const [key, value] of entries) {
      const result = db
        .prepare(`UPDATE family_characters SET ${key} = ?, updated_at = ? WHERE user_id = ? AND id = ?`)
        .run(JSON.stringify(value ?? null), nowIso(), userId, id);
      if (result.changes === 0) throw new FamilyStoreError(404, "没有找到这个家庭角色。");
    }
    return hydrate(
      db.prepare("SELECT * FROM family_characters WHERE id = ?").get(id) as StoredRow,
    );
  });
}

/** Files first, then the row (and its voice binding). */
export async function deleteFamilyCharacter(userId: string, id: string) {
  if (!getFamilyCharacter(userId, id)) return false;
  await removeMediaDirectory(FAMILY_PHOTO_BUCKET, `${userId}/${id}`);
  withTransaction((db) => {
    db.prepare("DELETE FROM family_character_voices WHERE user_id = ? AND family_character_id = ?").run(userId, id);
    db.prepare("DELETE FROM family_characters WHERE user_id = ? AND id = ?").run(userId, id);
  });
  return true;
}

export async function saveFamilyPhoto(input: {
  userId: string;
  characterId: string;
  name: "source" | "canonical";
  bytes: Buffer;
  contentType: string;
}) {
  if (!UUID.test(input.characterId)) throw new FamilyStoreError(400, "角色编号无效。");
  const extension = PHOTO_TYPES[input.contentType];
  if (!extension) throw new FamilyStoreError(415, "请上传 JPG、PNG 或 WebP 图片。");
  if (input.bytes.length === 0 || input.bytes.length > MAX_PHOTO_BYTES) {
    throw new FamilyStoreError(413, "图片需在 8MB 以内。");
  }
  const path = `${input.userId}/${input.characterId}/${input.name}.${extension}`;
  // Drop older copies with another extension so only one file per role remains.
  await removeMediaObjects(
    FAMILY_PHOTO_BUCKET,
    Object.values(PHOTO_TYPES)
      .filter((value) => value !== extension)
      .map((value) => `${input.userId}/${input.characterId}/${input.name}.${value}`),
  );
  await writeMediaObject({
    bucket: FAMILY_PHOTO_BUCKET,
    path,
    data: input.bytes,
    contentType: input.contentType,
  });
  return path;
}

export async function removeFamilyPhotoPaths(userId: string, paths: string[]) {
  const owned = paths.filter((path) => path.startsWith(`${userId}/`) && !path.includes(".."));
  if (owned.length) await removeMediaObjects(FAMILY_PHOTO_BUCKET, owned);
}

export function familyPhotoUrls(rows: FamilyCharacterRow[]) {
  const urls: Record<string, string> = {};
  for (const row of rows) {
    for (const path of [row.source_photo_path, row.canonical_photo_path]) {
      if (path) urls[path] = `${buildMediaUrl(FAMILY_PHOTO_BUCKET, path)}?v=${encodeURIComponent(row.updated_at)}`;
    }
  }
  return urls;
}

/** Atomic claim used by canonical-image generation. */
export function claimCanonicalGeneration(userId: string, id: string, expectedCount: number, max: number) {
  const result = getDatabase()
    .prepare(
      `UPDATE family_characters
       SET status = 'processing', error_message = NULL,
           canonical_generation_count = canonical_generation_count + 1, updated_at = ?
       WHERE user_id = ? AND id = ? AND canonical_generation_count = ?
         AND status <> 'processing' AND canonical_generation_count < ?`,
    )
    .run(nowIso(), userId, id, expectedCount, max);
  return result.changes > 0 ? expectedCount + 1 : null;
}

export function finishCanonicalGeneration(
  userId: string,
  id: string,
  outcome:
    | { ok: true; canonicalPath: string; crop: unknown }
    | { ok: false; message: string; generationCount: number },
) {
  const db = getDatabase();
  if (outcome.ok) {
    db.prepare(
      `UPDATE family_characters SET canonical_photo_path = ?, canonical_crop = ?,
         status = 'ready', error_message = NULL, updated_at = ?
       WHERE user_id = ? AND id = ?`,
    ).run(outcome.canonicalPath, JSON.stringify(outcome.crop), nowIso(), userId, id);
  } else {
    db.prepare(
      `UPDATE family_characters SET status = 'failed', error_message = ?,
         canonical_generation_count = ?, updated_at = ?
       WHERE user_id = ? AND id = ?`,
    ).run(outcome.message.slice(0, 500), Math.max(0, outcome.generationCount), nowIso(), userId, id);
  }
}

export function newFamilyCharacterId() {
  return crypto.randomUUID();
}