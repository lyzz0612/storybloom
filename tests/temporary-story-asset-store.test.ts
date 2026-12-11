import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  chmod,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const originalEnvironment = {
  assetDir: process.env.STORYBLOOM_TEMP_ASSET_DIR,
  ttl: process.env.STORYBLOOM_TEMP_ASSET_TTL_SECONDS,
  maxBytes: process.env.STORYBLOOM_TEMP_ASSET_MAX_BYTES,
};
let assetDir = "";

function setOrDelete(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

function makePngBytes() {
  const bytes = Buffer.alloc(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.writeUInt32BE(13, 8);
  bytes.write("IHDR", 12, "ascii");
  return bytes;
}

function makeJpegBytes() {
  return Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);
}

function makeWebpBytes() {
  const bytes = Buffer.alloc(20);
  bytes.write("RIFF", 0, "ascii");
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write("WEBP", 8, "ascii");
  bytes.write("VP8X", 12, "ascii");
  return bytes;
}

function dataUri(contentType: string, bytes: Buffer) {
  return `data:${contentType};base64,${bytes.toString("base64")}`;
}

const principal = { type: "anonymous" as const, id: "anon-session-1" };
const otherPrincipal = { type: "anonymous" as const, id: "anon-session-2" };

beforeEach(async () => {
  assetDir = await mkdtemp(path.join(os.tmpdir(), "storybloom-temp-assets-"));
  process.env.STORYBLOOM_TEMP_ASSET_DIR = assetDir;
  vi.stubEnv("NODE_ENV", "test");
  delete process.env.STORYBLOOM_TEMP_ASSET_TTL_SECONDS;
  delete process.env.STORYBLOOM_TEMP_ASSET_MAX_BYTES;
  vi.resetModules();
});

afterEach(async () => {
  await rm(assetDir, { recursive: true, force: true });
  vi.unstubAllEnvs();
  setOrDelete("STORYBLOOM_TEMP_ASSET_DIR", originalEnvironment.assetDir);
  setOrDelete("STORYBLOOM_TEMP_ASSET_TTL_SECONDS", originalEnvironment.ttl);
  setOrDelete("STORYBLOOM_TEMP_ASSET_MAX_BYTES", originalEnvironment.maxBytes);
});
describe("temporary story asset store", () => {
  it("stores valid image bytes privately, keeps pending bytes unreadable, and commits by lease", async () => {
    const store = await import("@/lib/temporary-story-asset-store");
    const png = dataUri("image/png", makePngBytes());
    const result = await store.putTemporaryStoryAsset({
      source: png,
      storyId: "story-asset-1",
      page: 1,
      attemptId: "attempt-1",
      principal,
      now: 1_000,
    });

    expect(result.kind).toBe("stored");
    if (result.kind !== "stored") return;
    expect(result.assetId).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(result.imageUrl).toBe(
      `/api/story-assets/${result.assetId}`,
    );
    expect(
      await store.readTemporaryStoryAsset({
        assetId: result.assetId,
        principal,
        now: 1_001,
      }),
    ).toBeNull();

    const names = await readdir(assetDir);
    expect(names).toContain(`${result.assetId}.json`);
    expect(names).toContain(`${result.assetId}.png`);
    const directoryStats = await stat(assetDir);
    const metadataStats = await stat(path.join(assetDir, `${result.assetId}.json`));
    const bytesStats = await stat(path.join(assetDir, `${result.assetId}.png`));
    expect(directoryStats.mode & 0o777).toBe(0o700);
    expect(metadataStats.mode & 0o777).toBe(0o600);
    expect(bytesStats.mode & 0o777).toBe(0o600);

    const metadataText = await readFile(
      path.join(assetDir, `${result.assetId}.json`),
      "utf8",
    );
    expect(metadataText).not.toContain("data:image");
    expect(metadataText).not.toContain(png.split(",")[1]);

    await expect(
      store.commitTemporaryStoryAsset({
        assetId: result.assetId,
        lease: "x".repeat(32),
        principal,
        now: 1_002,
      }),
    ).resolves.toBe(false);
    await expect(
      store.commitTemporaryStoryAsset({
        assetId: result.assetId,
        lease: result.lease,
        principal: otherPrincipal,
        now: 1_002,
      }),
    ).resolves.toBe(false);
    await expect(
      store.commitTemporaryStoryAsset({
        assetId: result.assetId,
        lease: result.lease,
        principal,
        now: 1_002,
      }),
    ).resolves.toBe(true);

    vi.resetModules();
    const restartedStore = await import("@/lib/temporary-story-asset-store");
    const loaded = await restartedStore.readTemporaryStoryAsset({
      assetId: result.assetId,
      principal,
      now: 1_003,
    });
    expect(loaded).toMatchObject({
      assetId: result.assetId,
      storyId: "story-asset-1",
      page: 1,
      attemptId: "attempt-1",
      state: "committed",
      contentType: "image/png",
      bytes: makePngBytes(),
    });
    expect(loaded?.etag).toMatch(/^"[a-f0-9]{64}"$/);
  });

  it("accepts JPEG and WebP only when declared MIME matches magic bytes", async () => {
    const store = await import("@/lib/temporary-story-asset-store");
    for (const [contentType, bytes, extension] of [
      ["image/jpeg", makeJpegBytes(), "jpg"],
      ["image/webp", makeWebpBytes(), "webp"],
    ] as const) {
      const result = await store.putTemporaryStoryAsset({
        source: dataUri(contentType, bytes),
        storyId: `story-${extension}`,
        page: 2,
        principal,
      });
      expect(result.kind).toBe("stored");
      if (result.kind === "stored") {
        await store.commitTemporaryStoryAsset({
          assetId: result.assetId,
          lease: result.lease,
          principal,
        });
        await expect(
          stat(path.join(assetDir, `${result.assetId}.${extension}`)),
        ).resolves.toBeTruthy();
      }
    }

    await expect(
      store.putTemporaryStoryAsset({
        source: dataUri("image/png", makeJpegBytes()),
        storyId: "story-mismatch",
        page: 1,
        principal,
      }),
    ).rejects.toMatchObject({ code: "TEMP_ASSET_INVALID_SOURCE" });
  });

  it("passes through demo SVG and safe static paths without ingesting them", async () => {
    const store = await import("@/lib/temporary-story-asset-store");
    await expect(
      store.putTemporaryStoryAsset({
        source:
          "data:image/svg+xml;charset=UTF-8,%3Csvg%3EStoryBloom%20Demo%3C%2Fsvg%3E",
        storyId: "story-demo",
        page: 1,
        principal,
      }),
    ).resolves.toEqual({
      kind: "passthrough",
      imageUrl:
        "data:image/svg+xml;charset=UTF-8,%3Csvg%3EStoryBloom%20Demo%3C%2Fsvg%3E",
      reason: "demo-svg",
    });
    await expect(
      store.putTemporaryStoryAsset({
        source: "/library/book/page-1.webp",
        storyId: "story-static",
        page: 1,
        principal,
      }),
    ).resolves.toEqual({
      kind: "passthrough",
      imageUrl: "/library/book/page-1.webp",
      reason: "static-path",
    });
    await expect(readdir(assetDir)).resolves.toEqual([]);
  });

  it("rejects invalid images, oversized bytes, and unsafe static sources", async () => {
    const store = await import("@/lib/temporary-story-asset-store");
    const cases = [
      "data:image/png;base64,not-base64!",
      dataUri("image/png", Buffer.from("not-an-image")),
      "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==",
      "https://example.com/private.webp",
      "data:image/png;base64," + Buffer.alloc(8 * 1024 * 1024 + 1).toString("base64"),
    ];
    for (const source of cases) {
      await expect(
        store.putTemporaryStoryAsset({
          source,
          storyId: "story-invalid",
          page: 1,
          principal,
        }),
      ).rejects.toMatchObject({ code: "TEMP_ASSET_INVALID_SOURCE" });
    }
  });

  it("refuses a configured asset directory whose path traverses a symbolic link", async () => {
    const realDirectory = await mkdtemp(
      path.join(os.tmpdir(), "storybloom-temp-assets-real-"),
    );
    const linkDirectory = `${realDirectory}-link`;
    await symlink(realDirectory, linkDirectory, "dir");
    process.env.STORYBLOOM_TEMP_ASSET_DIR = path.join(linkDirectory, "assets");
    vi.resetModules();
    const store = await import("@/lib/temporary-story-asset-store");

    await expect(
      store.putTemporaryStoryAsset({
        source: dataUri("image/png", makePngBytes()),
        storyId: "story-symlink",
        page: 1,
        principal,
      }),
    ).rejects.toMatchObject({ code: "TEMP_ASSET_STORAGE_UNAVAILABLE" });
    await rm(linkDirectory, { force: true });
    await rm(realDirectory, { recursive: true, force: true });
  });

  it("enforces expiry, touch, discard, delete, and principal isolation", async () => {
    const store = await import("@/lib/temporary-story-asset-store");
    const result = await store.putTemporaryStoryAsset({
      source: dataUri("image/png", makePngBytes()),
      storyId: "story-life-1",
      page: 1,
      principal,
      ttlSeconds: 2,
      now: 10_000,
    });
    expect(result.kind).toBe("stored");
    if (result.kind !== "stored") return;

    await expect(
      store.commitTemporaryStoryAsset({
        assetId: result.assetId,
        lease: result.lease,
        principal,
        now: 10_001,
      }),
    ).resolves.toBe(true);
    await expect(
      store.readTemporaryStoryAsset({
        assetId: result.assetId,
        principal: otherPrincipal,
        now: 10_001,
      }),
    ).resolves.toBeNull();
    await expect(
      store.touchTemporaryStoryAssets({
        storyId: "story-life-1",
        principal,
        ttlSeconds: 100,
        now: 10_001,
      }),
    ).resolves.toBe(1);
    await expect(
      store.readTemporaryStoryAsset({
        assetId: result.assetId,
        principal,
        now: 11_000,
      }),
    ).resolves.toMatchObject({ state: "committed" });
    await expect(
      store.deleteTemporaryStoryAssets({
        storyId: "story-life-1",
        principal: otherPrincipal,
      }),
    ).resolves.toBe(0);
    await expect(
      store.deleteTemporaryStoryAsset({
        assetId: result.assetId,
        principal,
      }),
    ).resolves.toBe(true);
    await expect(
      store.readTemporaryStoryAsset({
        assetId: result.assetId,
        principal,
      }),
    ).resolves.toBeNull();

    const discarded = await store.putTemporaryStoryAsset({
      source: dataUri("image/png", makePngBytes()),
      storyId: "story-discarded",
      page: 3,
      principal,
    });
    expect(discarded.kind).toBe("stored");
    if (discarded.kind === "stored") {
      await expect(
        store.discardTemporaryStoryAsset({
          assetId: discarded.assetId,
          lease: discarded.lease,
          principal: otherPrincipal,
        }),
      ).resolves.toBe(false);
      await expect(
        store.discardTemporaryStoryAsset({
          assetId: discarded.assetId,
          lease: discarded.lease,
          principal,
        }),
      ).resolves.toBe(true);
      await expect(
        stat(path.join(assetDir, `${discarded.assetId}.json`)),
      ).rejects.toThrow();
    }

    const expired = await store.putTemporaryStoryAsset({
      source: dataUri("image/png", makePngBytes()),
      storyId: "story-expired",
      page: 1,
      principal,
      ttlSeconds: 1,
      now: 20_000,
    });
    expect(expired.kind).toBe("stored");
    if (expired.kind === "stored") {
      await expect(
        store.sweepExpiredTemporaryStoryAssets(21_001),
      ).resolves.toMatchObject({ deletedExpiredAssets: 1 });
      await expect(
        stat(path.join(assetDir, `${expired.assetId}.json`)),
      ).rejects.toThrow();
    }
  });

  it("grants a second principal by hash without exposing either principal id", async () => {
    const store = await import("@/lib/temporary-story-asset-store");
    const userPrincipal = { type: "user" as const, id: "user-opaque-1" };
    const result = await store.putTemporaryStoryAsset({
      source: dataUri("image/png", makePngBytes()),
      storyId: "story-grant",
      page: 1,
      principal,
      now: 30_000,
    });
    expect(result.kind).toBe("stored");
    if (result.kind !== "stored") return;

    await expect(
      store.grantTemporaryStoryAssetPrincipal({
        assetId: result.assetId,
        lease: "x".repeat(32),
        ownerPrincipal: principal,
        grantedPrincipal: userPrincipal,
        now: 30_001,
      }),
    ).resolves.toBe(false);
    await expect(
      store.grantTemporaryStoryAssetPrincipal({
        assetId: result.assetId,
        lease: result.lease,
        ownerPrincipal: principal,
        grantedPrincipal: userPrincipal,
        now: 30_001,
      }),
    ).resolves.toBe(true);
    await store.commitTemporaryStoryAsset({
      assetId: result.assetId,
      lease: result.lease,
      principal,
      now: 30_002,
    });
    await expect(
      store.readTemporaryStoryAsset({
        assetId: result.assetId,
        principal: userPrincipal,
        now: 30_003,
      }),
    ).resolves.toMatchObject({ state: "committed" });
    const metadataText = await readFile(
      path.join(assetDir, `${result.assetId}.json`),
      "utf8",
    );
    expect(metadataText).not.toContain(principal.id);
    expect(metadataText).not.toContain(userPrincipal.id);
    expect(JSON.parse(metadataText).grantedPrincipalHashes).toHaveLength(1);
    await expect(
      store.touchTemporaryStoryAssets({
        storyId: "story-grant",
        principal: userPrincipal,
        ttlSeconds: 100_000,
        now: 30_004,
      }),
    ).resolves.toBe(0);
    await expect(
      store.deleteTemporaryStoryAsset({
        assetId: result.assetId,
        principal: userPrincipal,
      }),
    ).resolves.toBe(false);
    await expect(
      store.grantTemporaryStoryAssetPrincipal({
        assetId: result.assetId,
        lease: result.lease,
        ownerPrincipal: principal,
        grantedPrincipal: { type: "user", id: "late-grant" },
        now: 30_005,
      }),
    ).resolves.toBe(false);
    await expect(
      store.deleteTemporaryStoryAsset({
        assetId: result.assetId,
        principal,
      }),
    ).resolves.toBe(true);
  });

  it("accepts real asset ingestion in production on the single-replica local backend", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.resetModules();
    const store = await import("@/lib/temporary-story-asset-store");

    const result = await store.putTemporaryStoryAsset({
      source: dataUri("image/png", makePngBytes()),
      storyId: "story-production",
      page: 1,
      principal,
    });
    expect(result).toMatchObject({ kind: "stored" });
    if (result.kind !== "stored") throw new Error("expected stored asset");
    await expect(readdir(assetDir)).resolves.toEqual(
      expect.arrayContaining([`${result.assetId}.json`, `${result.assetId}.png`]),
    );
  });

});
