import "server-only";

import crypto from "node:crypto";
import { getDatabase, nowIso } from "@/lib/db/sqlite";
import { normalizeR2Directory } from "@/lib/storage/r2-directory";

/**
 * Model and provider settings edited in the admin console.
 *
 * Secrets are stored with AES-256-GCM under STORYBLOOM_MASTER_KEY; a copied
 * database file alone does not reveal them. The admin page shows plaintext.
 *
 * Applying settings: every provider module already reads `process.env` on each
 * call, so stored values are overlaid onto `process.env` at startup and after
 * each save. Keys never saved in the admin keep their container env value.
 */
export type SettingDefinition = {
  key: string;
  label: string;
  group: "text" | "image" | "audio" | "storage";
  secret: boolean;
  hint?: string;
};

export const SETTING_DEFINITIONS: readonly SettingDefinition[] = [
  { key: "STORY_TEXT_PROVIDER", label: "文本提供商（cpa / agnes / bailian）", group: "text", secret: false },
  { key: "CPA_BASE_URL", label: "文本接口地址（CPA / OpenAI 兼容）", group: "text", secret: false },
  { key: "CPA_API_KEY", label: "文本接口 API key", group: "text", secret: true },
  { key: "STORY_TEXT_MODEL", label: "文本模型名", group: "text", secret: false },
  { key: "CHARACTER_VISION_MODEL", label: "照片识别模型名", group: "text", secret: false },
  { key: "BAILIAN_TEXT_BASE_URL", label: "百炼文本接口地址", group: "text", secret: false },
  { key: "BAILIAN_TOKEN_KEY", label: "百炼 key（文本/视频旁白）", group: "text", secret: true },
  { key: "AGNES_API_KEY", label: "Agnes key", group: "text", secret: true },
  { key: "IMAGE_PROVIDER_ORDER", label: "图片 provider 顺序（逗号分隔）", group: "image", secret: false },
  { key: "IMAGE_TO_IMAGE_PROVIDER_ORDER", label: "参考图生图 provider 顺序", group: "image", secret: false },
  { key: "CPA_IMAGE_MODEL", label: "CPA 图片模型", group: "image", secret: false },
  { key: "OPENAI_BASE_URL", label: "OpenAI 图片接口地址", group: "image", secret: false },
  { key: "OPENAI_API_KEY", label: "OpenAI 图片 key", group: "image", secret: true },
  { key: "OPENAI_IMAGE_MODEL", label: "OpenAI 图片模型", group: "image", secret: false },
  { key: "ORBITIX_BASE_URL", label: "Orbitix 接口地址", group: "image", secret: false },
  { key: "ORBITIX_API_KEY", label: "Orbitix key", group: "image", secret: true },
  { key: "ORBITIX_IMAGE_MODEL", label: "Orbitix 图片模型", group: "image", secret: false },
  { key: "AGNES_IMAGE_MODEL", label: "Agnes 图片模型", group: "image", secret: false },
  { key: "DASHSCOPE_API_KEY", label: "通义万相 key", group: "image", secret: true },
  { key: "DASHSCOPE_IMAGE_MODEL", label: "通义万相模型", group: "image", secret: false },
  { key: "HUGGINGFACE_API_TOKEN", label: "HuggingFace token", group: "image", secret: true },
  { key: "HUGGINGFACE_IMAGE_MODEL", label: "HuggingFace 模型", group: "image", secret: false },
  { key: "MIMO_API_KEY", label: "小米 MiMo key（家庭声音）", group: "audio", secret: true },
  { key: "GEMINI_API_KEY", label: "Gemini key（朗读）", group: "audio", secret: true },
  { key: "GEMINI_TTS_MODEL", label: "Gemini 朗读模型", group: "audio", secret: false },
  { key: "R2_ENDPOINT", label: "R2 S3 API 地址", group: "storage", secret: false },
  { key: "R2_BUCKET", label: "R2 Bucket", group: "storage", secret: false },
  { key: "R2_ACCESS_KEY_ID", label: "R2 Access Key ID", group: "storage", secret: true },
  { key: "R2_SECRET_ACCESS_KEY", label: "R2 Secret Access Key", group: "storage", secret: true },
  { key: "R2_DIRECTORY", label: "R2 目录（bucket 内路径，留空 = 根目录）", group: "storage", secret: false },
  { key: "MEDIA_ORPHAN_GRACE_DAYS", label: "草稿媒体保留天数（1~90 天）", group: "storage", secret: false, hint: "默认 2 天；只回收未被当前草稿页面引用且超过保留期的文件。" },
];

const DEFINITIONS = new Map(SETTING_DEFINITIONS.map((item) => [item.key, item]));
const MAX_VALUE_LENGTH = 4096;
const CIPHER_PREFIX = "gcm1:";

export class SettingsError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
    this.name = "SettingsError";
  }
}

const DEFAULT_MEDIA_ORPHAN_GRACE_DAYS = 2;

function parseMediaOrphanGraceDays(value: string) {
  if (!/^\d+$/.test(value)) return null;
  const days = Number(value);
  return days >= 1 && days <= 90 ? days : null;
}

export function getMediaOrphanGraceDays() {
  const value = process.env.MEDIA_ORPHAN_GRACE_DAYS?.trim();
  return (value && parseMediaOrphanGraceDays(value)) || DEFAULT_MEDIA_ORPHAN_GRACE_DAYS;
}

function masterKey() {
  const raw = process.env.STORYBLOOM_MASTER_KEY?.trim();
  if (!raw) return null;
  // Accept 64 hex chars or base64; otherwise derive 32 bytes from the text.
  if (/^[0-9a-f]{64}$/i.test(raw)) return Buffer.from(raw, "hex");
  const decoded = Buffer.from(raw, "base64");
  if (decoded.length === 32) return decoded;
  return crypto.createHash("sha256").update(raw).digest();
}

export function isMasterKeyConfigured() {
  return masterKey() !== null;
}

export function encryptSecret(plaintext: string) {
  const key = masterKey();
  if (!key) throw new SettingsError("未设置 STORYBLOOM_MASTER_KEY，无法保存密钥。", 503);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return CIPHER_PREFIX + Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
}

export function decryptSecret(stored: string) {
  if (!stored.startsWith(CIPHER_PREFIX)) return null;
  const key = masterKey();
  if (!key) return null;
  try {
    const raw = Buffer.from(stored.slice(CIPHER_PREFIX.length), "base64url");
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    // Wrong master key or tampered value.
    return null;
  }
}

type SettingRow = { key: string; value: string; is_secret: number; updated_at: string };

function readRows() {
  return getDatabase().prepare("SELECT * FROM app_settings").all() as SettingRow[];
}

// Snapshot of the container env before any overlay, so clearing a setting
// restores the original value instead of leaving the old admin value behind.
const originalEnv = new Map<string, string | undefined>();

function overlay(key: string, value: string | null) {
  if (!originalEnv.has(key)) originalEnv.set(key, process.env[key]);
  if (value === null) {
    const original = originalEnv.get(key);
    if (original === undefined) delete process.env[key];
    else process.env[key] = original;
  } else {
    process.env[key] = value;
  }
}

let applied = false;

/** Applies a runtime env override while remembering the container value. */
export function overlayEnv(key: string, value: string | null) {
  overlay(key, value);
}

/** Loads stored settings into process.env; idempotent, runs on first use. */
export function applyStoredSettings(force = false) {
  if (applied && !force) return;
  applied = true;
  for (const row of readRows()) {
    if (!DEFINITIONS.has(row.key)) continue;
    const value = row.is_secret ? decryptSecret(row.value) : row.value;
    if (value !== null) overlay(row.key, value);
  }
}

export type SettingView = SettingDefinition & {
  value: string;
  source: "admin" | "env" | "unset";
  decryptFailed?: boolean;
  updatedAt?: string;
};

export function listSettings(): SettingView[] {
  const rows = new Map(readRows().map((row) => [row.key, row]));
  return SETTING_DEFINITIONS.map((definition) => {
    const row = rows.get(definition.key);
    if (row) {
      const value = row.is_secret ? decryptSecret(row.value) : row.value;
      return {
        ...definition,
        value: value ?? "",
        source: "admin" as const,
        decryptFailed: value === null,
        updatedAt: row.updated_at,
      };
    }
    const envValue = originalEnv.has(definition.key)
      ? originalEnv.get(definition.key)
      : process.env[definition.key];
    return {
      ...definition,
      value: envValue || "",
      source: envValue ? ("env" as const) : ("unset" as const),
    };
  });
}

/** `null` removes the stored value and falls back to the container env. */
export function saveSettings(changes: Record<string, string | null>) {
  const db = getDatabase();
  const now = nowIso();
  const upsert = db.prepare(
    `INSERT INTO app_settings (key, value, is_secret, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, is_secret = excluded.is_secret, updated_at = excluded.updated_at`,
  );
  const remove = db.prepare("DELETE FROM app_settings WHERE key = ?");
  const prepared: Array<[string, string | null, SettingDefinition]> = [];
  for (const [key, raw] of Object.entries(changes)) {
    const definition = DEFINITIONS.get(key);
    if (!definition) throw new SettingsError(`未知配置项：${key}`);
    let value = raw === null ? null : String(raw).trim();
    if (value !== null && key === "R2_DIRECTORY") {
      try {
        value = normalizeR2Directory(value);
      } catch (error) {
        throw new SettingsError(error instanceof Error ? error.message : "R2 目录无效。");
      }
    }
    if (value !== null && value !== "" && key === "MEDIA_ORPHAN_GRACE_DAYS" && parseMediaOrphanGraceDays(value) === null) {
      throw new SettingsError("草稿媒体保留天数必须是 1~90 的整数。");
    }
    if (value !== null && value.length > MAX_VALUE_LENGTH) {
      throw new SettingsError(`${definition.label} 过长。`);
    }
    // An empty R2 directory means the bucket root, not "inherit the env".
    const stored = value === "" && key !== "R2_DIRECTORY" ? null : value;
    prepared.push([key, stored, definition]);
  }
  db.transaction(() => {
    for (const [key, value, definition] of prepared) {
      if (value === null) remove.run(key);
      else upsert.run(key, definition.secret ? encryptSecret(value) : value, definition.secret ? 1 : 0, now);
    }
  })();
  for (const [key, value] of prepared) overlay(key, value);
}
