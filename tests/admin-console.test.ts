import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

let dataRoot = "";

async function load() {
  vi.resetModules();
  return {
    sqlite: await import("@/lib/db/sqlite"),
    settings: await import("@/lib/admin/app-settings"),
    admin: await import("@/lib/admin/admin-session"),
    users: await import("@/lib/auth/users"),
    session: await import("@/lib/auth/session"),
  };
}

beforeEach(async () => {
  dataRoot = await mkdtemp(path.join(os.tmpdir(), "storybloom-admin-"));
  vi.stubEnv("STORYBLOOM_DATA_DIR", dataRoot);
  vi.stubEnv("STORYBLOOM_DB_PATH", path.join(dataRoot, "db", "test.sqlite"));
  vi.stubEnv("STORYBLOOM_MEDIA_DIR", path.join(dataRoot, "media"));
  vi.stubEnv("STORYBLOOM_MASTER_KEY", "unit-test-master-key");
  vi.stubEnv("ADMIN_PASSWORD", "admin-pass-123");
  vi.stubEnv("ADMIN_COOKIE_SECRET", "cookie-secret-0123456789");
});

afterEach(async () => {
  (await import("@/lib/db/sqlite")).closeDatabase();
  vi.unstubAllEnvs();
  await rm(dataRoot, { recursive: true, force: true });
});

function cookieRequest(value: string) {
  return new Request("http://127.0.0.1/api/admin/users", {
    headers: { cookie: `sb_admin=${value}` },
  });
}

describe("admin session", () => {
  it("accepts only the cookie derived from the current password", async () => {
    const { admin } = await load();
    const { NextResponse } = await import("next/server");
    const response = admin.setAdminCookie(NextResponse.json({}), new Request("http://127.0.0.1/"));
    const value = response.cookies.get("sb_admin")!.value;

    expect(admin.isAdminRequest(cookieRequest(value))).toBe(true);
    expect(admin.isAdminRequest(cookieRequest("forged"))).toBe(false);
    expect(admin.verifyAdminPassword("admin-pass-123")).toBe(true);
    expect(admin.verifyAdminPassword("wrong")).toBe(false);

    vi.stubEnv("ADMIN_PASSWORD", "rotated-password");
    expect(admin.isAdminRequest(cookieRequest(value))).toBe(false);
  });

  it("does not treat a user session cookie as admin, or the admin cookie as a user", async () => {
    const { admin, users, session } = await load();
    await users.createUser({ username: "mama", password: "secret1" });
    const signed = await session.signIn("mama", "secret1");
    const userRequest = new Request("http://127.0.0.1/", {
      headers: { cookie: `sb_session=${signed!.token}` },
    });
    expect(admin.isAdminRequest(userRequest)).toBe(false);

    const { NextResponse } = await import("next/server");
    const adminValue = admin
      .setAdminCookie(NextResponse.json({}), new Request("http://127.0.0.1/"))
      .cookies.get("sb_admin")!.value;
    await expect(session.getAuthenticatedUser(cookieRequest(adminValue))).resolves.toBeNull();
  });
});

describe("app settings", () => {
  it("stores secrets encrypted and shows plaintext to the admin", async () => {
    const { settings, sqlite } = await load();
    settings.saveSettings({ CPA_API_KEY: "sk-secret-value", CPA_BASE_URL: "https://a.example/v1" });

    const rows = sqlite.getDatabase().prepare("SELECT key, value, is_secret FROM app_settings").all() as Array<{
      key: string;
      value: string;
      is_secret: number;
    }>;
    const secret = rows.find((row) => row.key === "CPA_API_KEY")!;
    expect(secret.is_secret).toBe(1);
    expect(secret.value).not.toContain("sk-secret-value");
    expect(rows.find((row) => row.key === "CPA_BASE_URL")!.value).toBe("https://a.example/v1");

    const view = settings.listSettings().find((item) => item.key === "CPA_API_KEY")!;
    expect(view).toMatchObject({ value: "sk-secret-value", source: "admin" });
    expect(process.env.CPA_API_KEY).toBe("sk-secret-value");
  });

  it("cannot decrypt with a different master key", async () => {
    const { settings } = await load();
    const stored = settings.encryptSecret("sk-secret-value");
    expect(settings.decryptSecret(stored)).toBe("sk-secret-value");
    vi.stubEnv("STORYBLOOM_MASTER_KEY", "another-key");
    expect(settings.decryptSecret(stored)).toBeNull();
  });

  it("clearing a setting falls back to the container env value", async () => {
    vi.stubEnv("CPA_BASE_URL", "https://env.example/v1");
    const { settings } = await load();
    settings.saveSettings({ CPA_BASE_URL: "https://admin.example/v1" });
    expect(process.env.CPA_BASE_URL).toBe("https://admin.example/v1");
    settings.saveSettings({ CPA_BASE_URL: null });
    expect(process.env.CPA_BASE_URL).toBe("https://env.example/v1");
    expect(settings.listSettings().find((item) => item.key === "CPA_BASE_URL")).toMatchObject({
      source: "env",
      value: "https://env.example/v1",
    });
  });

  it("rejects unknown keys", async () => {
    const { settings } = await load();
    expect(() => settings.saveSettings({ NODE_ENV: "x" })).toThrow(settings.SettingsError);
  });
});

describe("user deletion", () => {
  it("removes media directories first and all owned rows", async () => {
    const { users, sqlite, session } = await load();
    const user = await users.createUser({ username: "mama", password: "secret1" });
    await session.signIn("mama", "secret1");
    const db = sqlite.getDatabase();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO stories (id, user_id, client_story_id, title, story_snapshot, status, created_at, updated_at)
       VALUES ('s1', ?, 'c1', 't', '{}', 'complete', ?, ?)`,
    ).run(user.id, now, now);
    db.prepare(
      `INSERT INTO story_assets (story_id, asset_key, rel_path, mime_type, created_at)
       VALUES ('s1', 'page-01', 'x', 'image/webp', ?)`,
    ).run(now);
    const storyDir = path.join(dataRoot, "media", "story-archive", user.id, "s1");
    await mkdir(storyDir, { recursive: true });
    await writeFile(path.join(storyDir, "page-01.webp"), "x");

    await expect(users.deleteUser(user.id)).resolves.toBe(true);
    for (const table of ["users", "sessions", "stories", "story_assets", "generations"]) {
      const count = (db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as { count: number }).count;
      expect(count, table).toBe(0);
    }
    await expect(readdir(path.join(dataRoot, "media", "story-archive"))).resolves.toEqual([]);
    await expect(session.signIn("mama", "secret1")).resolves.toBeNull();
  });
});