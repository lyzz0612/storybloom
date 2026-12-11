import "server-only";

import { getDatabase, withTransaction } from "@/lib/db/sqlite";

/**
 * SQLite-backed key/value store replacing Upstash Redis.
 *
 * Only the command surface the app actually used is implemented:
 * get / set / del / incr / decr / expire. Expired rows are removed lazily on
 * read and by a bounded sweep, so a restart never resurrects stale entries.
 */
const SWEEP_BATCH = 200;

function currentSeconds() {
  return Math.floor(Date.now() / 1000);
}

function sweepExpired(batch = SWEEP_BATCH) {
  const db = getDatabase();
  db.prepare(
    `DELETE FROM kv WHERE key IN (
       SELECT key FROM kv WHERE expires_at IS NOT NULL AND expires_at <= ?
       LIMIT ?
     )`,
  ).run(currentSeconds(), batch);
}

function readRow(key: string) {
  const db = getDatabase();
  const row = db
    .prepare("SELECT value, expires_at FROM kv WHERE key = ?")
    .get(key) as { value: string; expires_at: number | null } | undefined;
  if (!row) return null;
  if (row.expires_at !== null && row.expires_at <= currentSeconds()) {
    db.prepare("DELETE FROM kv WHERE key = ?").run(key);
    return null;
  }
  return row;
}

export function getValue<T = unknown>(key: string): T | null {
  const row = readRow(key);
  if (!row) return null;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return row.value as unknown as T;
  }
}

export function setValue(
  key: string,
  value: unknown,
  options: { ttlSeconds?: number } = {},
) {
  const db = getDatabase();
  const expiresAt = options.ttlSeconds
    ? currentSeconds() + Math.max(1, Math.floor(options.ttlSeconds))
    : null;
  db.prepare(
    `INSERT INTO kv (key, value, expires_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at`,
  ).run(key, JSON.stringify(value), expiresAt);
  sweepExpired(8);
}

export function deleteValue(key: string) {
  getDatabase().prepare("DELETE FROM kv WHERE key = ?").run(key);
  return true;
}

export function touchExpiry(key: string, ttlSeconds: number) {
  getDatabase()
    .prepare("UPDATE kv SET expires_at = ? WHERE key = ?")
    .run(currentSeconds() + Math.max(1, Math.floor(ttlSeconds)), key);
}

/** Atomic increment; returns the new value. Missing keys start from 0. */
export function incrementValue(key: string, by = 1) {
  return withTransaction((db) => {
    const row = db
      .prepare("SELECT value, expires_at FROM kv WHERE key = ?")
      .get(key) as { value: string; expires_at: number | null } | undefined;
    const expired = row?.expires_at != null && row.expires_at <= currentSeconds();
    let current = 0;
    if (row && !expired) {
      const parsed = Number.parseInt(row.value, 10);
      current = Number.isFinite(parsed) ? parsed : 0;
    }
    const next = current + by;
    db.prepare(
      `INSERT INTO kv (key, value, expires_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    ).run(key, String(next), expired ? null : row?.expires_at ?? null);
    return next;
  });
}

/** Counter that never goes below zero. */
export function decrementValue(key: string, by = 1) {
  return withTransaction((db) => {
    const row = db
      .prepare("SELECT value FROM kv WHERE key = ?")
      .get(key) as { value: string } | undefined;
    const parsed = row ? Number.parseInt(row.value, 10) : 0;
    const current = Number.isFinite(parsed) ? parsed : 0;
    const next = Math.max(0, current - by);
    db.prepare(
      `INSERT INTO kv (key, value, expires_at) VALUES (?, ?, NULL)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    ).run(key, String(next));
    return next;
  });
}

export function sweepExpiredValues(limit = SWEEP_BATCH) {
  sweepExpired(limit);
}