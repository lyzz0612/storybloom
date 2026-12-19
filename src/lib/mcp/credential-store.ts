import "server-only";

import crypto from "node:crypto";
import { decryptSecret, encryptSecret } from "@/lib/admin/app-settings";
import { getAdminConfig } from "@/lib/admin/admin-session";
import type { AuthenticatedUser } from "@/lib/auth/session";
import { getBearerToken } from "@/lib/auth/session";
import { getDatabase, nowIso } from "@/lib/db/sqlite";

const TOKEN_PREFIX = "sbmcp_";
const TOKEN_PATTERN = /^sbmcp_[A-Za-z0-9_-]{43}$/;
const ADMIN_SUBJECT_ID = "default";
const LAST_USED_REFRESH_MS = 5 * 60 * 1000;

type CredentialRow = {
  subject_type: "user" | "admin";
  subject_id: string;
  token_hash: string;
  token_ciphertext: string;
  token_hint: string;
  created_at: string;
  updated_at: string;
  last_used_at: string | null;
};

export type McpCredentialView = {
  maskedKey: string;
  hint: string;
  createdAt: string;
  updatedAt: string;
  lastUsedAt: string | null;
  key?: string;
};

export type McpPrincipal =
  | { role: "user"; user: AuthenticatedUser }
  | { role: "admin" };

function hashToken(token: string) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function findCredential(subjectType: "user" | "admin", subjectId: string) {
  return getDatabase().prepare(
    "SELECT * FROM mcp_credentials WHERE subject_type = ? AND subject_id = ?",
  ).get(subjectType, subjectId) as CredentialRow | undefined;
}

function presentCredential(row: CredentialRow, reveal = false): McpCredentialView {
  const key = reveal ? decryptSecret(row.token_ciphertext) : null;
  return {
    maskedKey: `${TOKEN_PREFIX}${"•".repeat(12)}${row.token_hint}`,
    hint: row.token_hint,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastUsedAt: row.last_used_at,
    ...(key ? { key } : {}),
  };
}

export function getMcpCredential(
  subjectType: "user" | "admin",
  subjectId = ADMIN_SUBJECT_ID,
  reveal = false,
) {
  const row = findCredential(subjectType, subjectId);
  return row ? presentCredential(row, reveal) : null;
}

export function rotateMcpCredential(
  subjectType: "user" | "admin",
  subjectId = ADMIN_SUBJECT_ID,
) {
  const token = `${TOKEN_PREFIX}${crypto.randomBytes(32).toString("base64url")}`;
  const encrypted = encryptSecret(token);
  const now = nowIso();
  const db = getDatabase();
  db.prepare(`INSERT INTO mcp_credentials
    (subject_type, subject_id, token_hash, token_ciphertext, token_hint, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(subject_type, subject_id) DO UPDATE SET
      token_hash = excluded.token_hash,
      token_ciphertext = excluded.token_ciphertext,
      token_hint = excluded.token_hint,
      updated_at = excluded.updated_at,
      last_used_at = NULL`)
    .run(subjectType, subjectId, hashToken(token), encrypted, token.slice(-4), now, now);
  return presentCredential(findCredential(subjectType, subjectId)!, true);
}

function touchLastUsed(row: CredentialRow) {
  const now = Date.now();
  if (row.last_used_at && now - Date.parse(row.last_used_at) < LAST_USED_REFRESH_MS) return;
  getDatabase().prepare(
    "UPDATE mcp_credentials SET last_used_at = ? WHERE token_hash = ?",
  ).run(new Date(now).toISOString(), row.token_hash);
}

export function resolveMcpPrincipal(request: Request): McpPrincipal | null {
  const token = getBearerToken(request);
  if (!token || !TOKEN_PATTERN.test(token)) return null;
  const row = getDatabase().prepare(
    "SELECT * FROM mcp_credentials WHERE token_hash = ?",
  ).get(hashToken(token)) as CredentialRow | undefined;
  if (!row) return null;

  if (row.subject_type === "admin") {
    if (row.subject_id !== ADMIN_SUBJECT_ID || !getAdminConfig().configured) return null;
    touchLastUsed(row);
    return { role: "admin" };
  }

  const user = getDatabase().prepare(
    `SELECT id, username, display_name AS displayName, daily_limit AS dailyLimit, disabled
     FROM users WHERE id = ?`,
  ).get(row.subject_id) as (AuthenticatedUser & { disabled: number }) | undefined;
  if (!user || user.disabled) return null;
  touchLastUsed(row);
  return {
    role: "user",
    user: {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      dailyLimit: user.dailyLimit,
    },
  };
}
