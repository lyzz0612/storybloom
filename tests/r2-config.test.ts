import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let root: string;

beforeEach(() => {
  vi.resetModules();
  root = mkdtempSync(join(tmpdir(), "sb-r2-config-"));
  vi.stubEnv("STORYBLOOM_DB_PATH", join(root, "db.sqlite"));
  vi.stubEnv("STORYBLOOM_MASTER_KEY", "test-master-key");
  for (const key of ["R2_ENDPOINT", "R2_BUCKET", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_DIRECTORY"]) {
    vi.stubEnv(key, "");
  }
});

afterEach(async () => {
  (await import("@/lib/db/sqlite")).closeDatabase();
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe("R2 directory and configuration", () => {
  it("normalizes a path and rejects backslashes, empty segments and parent segments", async () => {
    const { normalizeR2Directory } = await import("@/lib/storage/r2-directory");
    expect(normalizeR2Directory("")).toBe("");
    expect(normalizeR2Directory(" / ")).toBe("");
    expect(normalizeR2Directory(" picture-book/books/ ")).toBe("picture-book/books");
    expect(() => normalizeR2Directory("picture-book//books")).toThrow(/空路径段/);
    expect(() => normalizeR2Directory("picture-book/../books")).toThrow(/\.\./);
    expect(() => normalizeR2Directory("picture-book\\books")).toThrow(/反斜杠/);
  });

  it("encrypts both R2 credentials and stores a normalized directory", async () => {
    const settings = await import("@/lib/admin/app-settings");
    const sqlite = await import("@/lib/db/sqlite");
    settings.saveSettings({
      R2_ENDPOINT: "https://account.r2.cloudflarestorage.com",
      R2_BUCKET: "picture-book",
      R2_ACCESS_KEY_ID: "access-key-id-value",
      R2_SECRET_ACCESS_KEY: "secret-access-key-value",
      R2_DIRECTORY: "/picture-book/books/",
    });

    const rows = sqlite.getDatabase().prepare("SELECT key, value, is_secret FROM app_settings").all() as Array<{
      key: string;
      value: string;
      is_secret: number;
    }>;
    const access = rows.find((row) => row.key === "R2_ACCESS_KEY_ID")!;
    const secret = rows.find((row) => row.key === "R2_SECRET_ACCESS_KEY")!;
    expect(access.is_secret).toBe(1);
    expect(secret.is_secret).toBe(1);
    expect(access.value).not.toContain("access-key-id-value");
    expect(secret.value).not.toContain("secret-access-key-value");
    expect(rows.find((row) => row.key === "R2_DIRECTORY")!.value).toBe("picture-book/books");

    expect(settings.listSettings().find((item) => item.key === "R2_ACCESS_KEY_ID")).toMatchObject({
      value: "access-key-id-value",
      source: "admin",
    });
    expect(settings.listSettings().find((item) => item.key === "R2_DIRECTORY")!.value).toBe("picture-book/books");
  });

  it("rejects an invalid directory before writing any R2 setting", async () => {
    const settings = await import("@/lib/admin/app-settings");
    const sqlite = await import("@/lib/db/sqlite");
    expect(() => settings.saveSettings({ R2_ENDPOINT: "https://r2.invalid", R2_DIRECTORY: "a//b" })).toThrow(/空路径段/);
    expect(sqlite.getDatabase().prepare("SELECT key FROM app_settings").all()).toEqual([]);
  });

  it("reads complete R2 configuration from the environment and reports missing items", async () => {
    const { readR2Config, R2ConfigError } = await import("@/lib/storage/r2-config");
    expect(() => readR2Config()).toThrow(R2ConfigError);
    try {
      readR2Config();
    } catch (error) {
      expect(error).toMatchObject({ code: "R2_NOT_CONFIGURED" });
    }

    vi.stubEnv("R2_ENDPOINT", "https://account.r2.cloudflarestorage.com");
    vi.stubEnv("R2_BUCKET", "picture-book");
    vi.stubEnv("R2_ACCESS_KEY_ID", "access-key-id");
    vi.stubEnv("R2_SECRET_ACCESS_KEY", "secret-key");
    vi.stubEnv("R2_DIRECTORY", "/env/books/");
    expect(readR2Config()).toEqual({
      endpoint: "https://account.r2.cloudflarestorage.com",
      bucket: "picture-book",
      accessKeyId: "access-key-id",
      secretAccessKey: "secret-key",
      directory: "env/books",
    });

    vi.stubEnv("R2_SECRET_ACCESS_KEY", "");
    expect(() => readR2Config()).toThrow(/R2 未配置完整/);
  });

  it("allows an empty directory and treats it as the bucket root", async () => {
    const settings = await import("@/lib/admin/app-settings");
    const { readR2Config } = await import("@/lib/storage/r2-config");
    vi.stubEnv("R2_DIRECTORY", "env/books");
    settings.saveSettings({
      R2_ENDPOINT: "https://account.r2.cloudflarestorage.com",
      R2_BUCKET: "picture-book",
      R2_ACCESS_KEY_ID: "access-key-id",
      R2_SECRET_ACCESS_KEY: "secret-key",
      R2_DIRECTORY: "",
    });
    expect(readR2Config().directory).toBe("");
  });
});
