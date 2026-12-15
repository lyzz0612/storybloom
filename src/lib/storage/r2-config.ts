import "server-only";

import { applyStoredSettings } from "@/lib/admin/app-settings";
import { normalizeR2Directory, R2DirectoryError } from "@/lib/storage/r2-directory";

/**
 * R2 is only an export destination. These settings are overlaid onto the
 * environment by the admin settings store, so no provider module needs to read
 * the SQLite rows directly.
 */
export type R2Config = {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  directory: string;
};

export class R2ConfigError extends Error {
  readonly status: number;

  constructor(
    readonly code: "R2_NOT_CONFIGURED" | "R2_DIRECTORY_INVALID",
    message: string,
  ) {
    super(message);
    this.name = "R2ConfigError";
    this.status = code === "R2_NOT_CONFIGURED" ? 503 : 400;
  }
}

function requiredEnv(name: string) {
  return process.env[name]?.trim() ?? "";
}

export function readR2Config(): R2Config {
  applyStoredSettings();
  const endpoint = requiredEnv("R2_ENDPOINT");
  const bucket = requiredEnv("R2_BUCKET");
  const accessKeyId = requiredEnv("R2_ACCESS_KEY_ID");
  const secretAccessKey = requiredEnv("R2_SECRET_ACCESS_KEY");
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    throw new R2ConfigError(
      "R2_NOT_CONFIGURED",
      "R2 未配置完整：请在后台填写 S3 endpoint、bucket、Access Key ID 和 Secret Access Key。",
    );
  }

  let directory: string;
  try {
    directory = normalizeR2Directory(process.env.R2_DIRECTORY);
  } catch (error) {
    if (error instanceof R2DirectoryError) {
      throw new R2ConfigError("R2_DIRECTORY_INVALID", error.message);
    }
    throw error;
  }

  return { endpoint, bucket, accessKeyId, secretAccessKey, directory };
}

export function readR2ConfigStatus(): { ready: true } | { ready: false; error: string } {
  try {
    readR2Config();
    return { ready: true };
  } catch (error) {
    if (error instanceof R2ConfigError) return { ready: false, error: error.message };
    throw error;
  }
}
