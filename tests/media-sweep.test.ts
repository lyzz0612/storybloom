import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let root = "";

async function load() {
  vi.resetModules();
  return {
    sqlite: await import("@/lib/db/sqlite"),
    media: await import("@/lib/media/media-store"),
    sweep: await import("@/lib/drafts/media-sweep"),
    settings: await import("@/lib/admin/app-settings"),
    admin: await import("@/lib/admin/admin-session"),
  };
}

async function putObject(bucket: string, storagePath: string, mtime: number) {
  const absolutePath = path.join(root, "media", bucket, ...storagePath.split("/"));
  await mkdir(path.dirname(absolutePath), { recursive: true });
  await writeFile(absolutePath, storagePath);
  const modified = new Date(mtime);
  await utimes(absolutePath, modified, modified);
}

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "storybloom-media-sweep-"));
  vi.stubEnv("STORYBLOOM_DATA_DIR", root);
  vi.stubEnv("STORYBLOOM_DB_PATH", path.join(root, "db", "test.sqlite"));
  vi.stubEnv("STORYBLOOM_MEDIA_DIR", path.join(root, "media"));
  vi.stubEnv("MEDIA_ORPHAN_GRACE_DAYS", "2");
  vi.stubEnv("ADMIN_PASSWORD", "admin-pass-123");
  vi.stubEnv("ADMIN_COOKIE_SECRET", "cookie-secret-0123456789");
});

afterEach(async () => {
  (await import("@/lib/db/sqlite")).closeDatabase();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

describe("draft media orphan sweep", () => {
  it("deletes only old unreferenced drafts objects and persists the result", async () => {
    const { sqlite, media, sweep } = await load();
    const now = Date.parse("2026-12-28T12:00:00.000Z");
    const old = now - 10 * 24 * 60 * 60 * 1000;
    const fresh = now - 60 * 60 * 1000;
    const referencedPath = "alice/draft-1/已 引用.webp";
    const oldOrphanPath = "alice/draft-1/old-orphan.webp";
    const freshOrphanPath = "alice/draft-1/fresh-orphan.webp";
    const bookPath = "alice/book-1/old-book.webp";
    await putObject("drafts", referencedPath, old);
    await putObject("drafts", oldOrphanPath, old);
    await putObject("drafts", freshOrphanPath, fresh);
    await putObject("books", bookPath, old);

    const timestamp = new Date(now).toISOString();
    sqlite.getDatabase().prepare(
      `INSERT INTO drafts (id, user_id, title, style, characters, created_at, updated_at)
       VALUES ('draft-1', 'alice', '测试', '水彩', '[]', ?, ?)`,
    ).run(timestamp, timestamp);
    sqlite.getDatabase().prepare(
      `INSERT INTO draft_pages
        (draft_id, page, id, kind, text, description, image_url, image_status)
       VALUES ('draft-1', 1, 'page-1', 'inner', '', '', ?, 'complete')`,
    ).run(media.buildMediaUrl("drafts", referencedPath));

    const result = await sweep.sweepOrphanDraftMedia(now);

    expect(result).toEqual({
      scannedAt: timestamp,
      retentionDays: 2,
      scanned: 3,
      candidates: 1,
      deleted: 1,
      failed: 0,
    });
    expect(await media.readMediaObject("drafts", oldOrphanPath)).toBeNull();
    expect(await media.readMediaObject("drafts", referencedPath)).not.toBeNull();
    expect(await media.readMediaObject("drafts", freshOrphanPath)).not.toBeNull();
    expect(await media.readMediaObject("books", bookPath)).not.toBeNull();
    expect(sweep.getMediaMaintenanceStatus()).toEqual({ retentionDays: 2, lastSweep: result });

    const listed = await media.listMediaObjects("drafts");
    expect(listed.find((item) => item.path === referencedPath)?.mtime).toEqual(expect.any(Number));
  });

  it("validates retention settings and falls back to two days", async () => {
    const { settings } = await load();
    vi.stubEnv("MEDIA_ORPHAN_GRACE_DAYS", "");

    expect(settings.getMediaOrphanGraceDays()).toBe(2);
    expect(settings.SETTING_DEFINITIONS.find((item) => item.key === "MEDIA_ORPHAN_GRACE_DAYS"))
      .toMatchObject({ group: "storage", secret: false });

    settings.saveSettings({ MEDIA_ORPHAN_GRACE_DAYS: "1" });
    expect(settings.getMediaOrphanGraceDays()).toBe(1);
    settings.saveSettings({ MEDIA_ORPHAN_GRACE_DAYS: "90" });
    expect(settings.getMediaOrphanGraceDays()).toBe(90);

    for (const value of ["0", "91", "-1", "1.5", "1e1", "abc"]) {
      expect(() => settings.saveSettings({ MEDIA_ORPHAN_GRACE_DAYS: value }), value)
        .toThrow(settings.SettingsError);
    }

    settings.saveSettings({ MEDIA_ORPHAN_GRACE_DAYS: null });
    expect(settings.getMediaOrphanGraceDays()).toBe(2);
  });

  it("requires admin authentication and supports status and immediate sweep routes", async () => {
    const { admin } = await load();
    const { GET, POST } = await import("@/app/api/admin/media/route");
    const { NextResponse } = await import("next/server");
    const url = "http://localhost/api/admin/media";

    expect((await GET(new Request(url))).status).toBe(401);
    expect((await POST(new Request(url, { method: "POST" }))).status).toBe(401);

    const login = new NextResponse();
    admin.setAdminCookie(login, new Request(url));
    const cookie = login.headers.get("set-cookie")!;
    const statusResponse = await GET(new Request(url, { headers: { cookie } }));
    expect(statusResponse.status).toBe(200);
    expect(statusResponse.headers.get("cache-control")).toContain("no-store");
    expect(await statusResponse.json()).toEqual({ retentionDays: 2, lastSweep: null });

    const sweepResponse = await POST(new Request(url, { method: "POST", headers: { cookie } }));
    expect(sweepResponse.status).toBe(200);
    expect(await sweepResponse.json()).toMatchObject({
      retentionDays: 2,
      lastSweep: { scanned: 0, candidates: 0, deleted: 0, failed: 0, scannedAt: expect.any(String) },
    });
  });
});
