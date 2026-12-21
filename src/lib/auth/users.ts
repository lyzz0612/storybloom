import "server-only";

import crypto from "node:crypto";
import { getDatabase, nowIso, withTransaction } from "@/lib/db/sqlite";
import { hashPassword } from "@/lib/auth/password";
import { removeMediaDirectory } from "@/lib/media/media-store";

export type UserRow = {
  id: string;
  username: string;
  password_hash: string;
  display_name: string | null;
  disabled: number;
  daily_limit: number | null;
  created_at: string;
  created_by: string;
};

export type PublicUser = {
  id: string;
  username: string;
  displayName: string | null;
  disabled: boolean;
  dailyLimit: number | null;
  createdAt: string;
};

const USERNAME_PATTERN = /^[A-Za-z0-9_.-]{2,32}$/;
const MIN_PASSWORD_LENGTH = 6;

export class UserInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UserInputError";
  }
}

export function toPublicUser(row: UserRow): PublicUser {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    disabled: Boolean(row.disabled),
    dailyLimit: row.daily_limit,
    createdAt: row.created_at,
  };
}

export function normalizeUsername(username: string) {
  const normalized = username.trim();
  if (!USERNAME_PATTERN.test(normalized)) {
    throw new UserInputError("用户名需为 2–32 位字母、数字、下划线、点或短横线。");
  }
  return normalized;
}

function validatePassword(password: string) {
  if (typeof password !== "string" || password.length < MIN_PASSWORD_LENGTH || password.length > 256) {
    throw new UserInputError(`密码长度需为 ${MIN_PASSWORD_LENGTH}–256 位。`);
  }
  return password;
}

function validateDailyLimit(value: number | null | undefined) {
  if (value === null || value === undefined) return null;
  if (!Number.isInteger(value) || value < 0 || value > 10_000) {
    throw new UserInputError("每日额度需为 0–10000 的整数，留空表示使用默认值。");
  }
  return value;
}

export function findUserByUsername(username: string) {
  return getDatabase()
    .prepare("SELECT * FROM users WHERE username = ?")
    .get(username.trim()) as UserRow | undefined;
}

export function findUserById(id: string) {
  return getDatabase().prepare("SELECT * FROM users WHERE id = ?").get(id) as
    | UserRow
    | undefined;
}

export function listUsers() {
  return getDatabase()
    .prepare("SELECT * FROM users ORDER BY created_at ASC")
    .all() as UserRow[];
}

export async function createUser(input: {
  username: string;
  password: string;
  displayName?: string | null;
  dailyLimit?: number | null;
}) {
  const username = normalizeUsername(input.username);
  const passwordHash = await hashPassword(validatePassword(input.password));
  const dailyLimit = validateDailyLimit(input.dailyLimit);
  const displayName = input.displayName?.trim().slice(0, 60) || null;
  const id = crypto.randomUUID();
  return withTransaction((db) => {
    if (db.prepare("SELECT 1 FROM users WHERE username = ?").get(username)) {
      throw new UserInputError("该用户名已存在。");
    }
    db.prepare(
      `INSERT INTO users (id, username, password_hash, display_name, disabled, daily_limit, created_at, created_by)
       VALUES (?, ?, ?, ?, 0, ?, ?, 'admin')`,
    ).run(id, username, passwordHash, displayName, dailyLimit, nowIso());
    return db.prepare("SELECT * FROM users WHERE id = ?").get(id) as UserRow;
  });
}

/** Sets a new password and signs the user out everywhere. */
export async function resetUserPassword(id: string, password: string) {
  const passwordHash = await hashPassword(validatePassword(password));
  return withTransaction((db) => {
    const result = db
      .prepare("UPDATE users SET password_hash = ? WHERE id = ?")
      .run(passwordHash, id);
    if (result.changes === 0) return false;
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
    return true;
  });
}

/** Disabling also deletes the user's sessions so old cookies stop working at once. */
export function setUserDisabled(id: string, disabled: boolean) {
  return withTransaction((db) => {
    const result = db
      .prepare("UPDATE users SET disabled = ? WHERE id = ?")
      .run(disabled ? 1 : 0, id);
    if (result.changes === 0) return false;
    if (disabled) db.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
    return true;
  });
}

export function setUserDailyLimit(id: string, dailyLimit: number | null) {
  const value = validateDailyLimit(dailyLimit);
  return (
    getDatabase()
      .prepare("UPDATE users SET daily_limit = ? WHERE id = ?")
      .run(value, id).changes > 0
  );
}

/** Buckets whose objects are stored under `<userId>/…`. */
const USER_MEDIA_BUCKETS = [
  "story-archive",
  "growth-record-photos",
  "inspiration-photos",
  "books",
  "family-photos",
  "family-voice-samples",
] as const;

/** Tables that carry a `user_id` column without a cascading foreign key. */
const USER_SCOPED_TABLES = [
  "books",
  "drafts",
  "story_texts",
  "inspirations",
  "story_assets_via_stories",
  "stories",
  "child_profiles",
  "family_characters",
  "family_character_voices",
  "family_voice_revocations",
  "account_voice_deletion_locks",
  "growth_record_photos",
  "growth_records",
  "growth_moment_assets",
  "storybook_versions",
  "growth_moments",
  "favorites",
  "reading_progress",
  "account_settings",
] as const;

/**
 * Deletes a user and everything they own: media directories first (a failure
 * there leaves the database untouched so the call can be retried), then rows.
 */
export async function deleteUser(id: string) {
  if (!findUserById(id)) return false;
  for (const bucket of USER_MEDIA_BUCKETS) {
    await removeMediaDirectory(bucket, id);
  }
  withTransaction((db) => {
    for (const table of USER_SCOPED_TABLES) {
      if (table === "story_assets_via_stories") {
        db.prepare(
          "DELETE FROM story_assets WHERE story_id IN (SELECT id FROM stories WHERE user_id = ?)",
        ).run(id);
        continue;
      }
      db.prepare(`DELETE FROM ${table} WHERE user_id = ?`).run(id);
    }
    db.prepare("DELETE FROM mcp_credentials WHERE subject_type = 'user' AND subject_id = ?").run(id);
    // sessions and generations cascade from users.
    db.prepare("DELETE FROM users WHERE id = ?").run(id);
  });
  return true;
}

export function countUserStories(id: string) {
  return (
    getDatabase()
      .prepare("SELECT COUNT(*) AS count FROM stories WHERE user_id = ?")
      .get(id) as { count: number }
  ).count;
}
