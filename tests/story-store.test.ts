import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import type { GenerateResponse } from "@/types";

let dataRoot = "";

async function loadStore() {
  vi.resetModules();
  const sqlite = await import("@/lib/db/sqlite");
  const store = await import("@/lib/stories/story-store");
  return { sqlite, store };
}

async function pngDataUri() {
  const bytes = await sharp({
    create: { width: 8, height: 8, channels: 3, background: "#3a7" },
  })
    .png()
    .toBuffer();
  return `data:image/png;base64,${bytes.toString("base64")}`;
}

function makeResult(
  storyId: string,
  pages: Array<Partial<GenerateResponse["pages"][number]>>,
): GenerateResponse {
  return {
    storyId,
    input: {
      childName: "小满",
      ageGroup: "3-5",
      theme: "adventure",
      style: "watercolor",
      language: "zh",
    } as GenerateResponse["input"],
    coverTitle: "小满的冒险",
    pages: pages.map((page, index) => ({
      page: index + 1,
      zhText: `第 ${index + 1} 页`,
      enText: `Page ${index + 1}`,
      illustrationPrompt: "a child",
      imageStatus: "pending",
      ...page,
    })) as GenerateResponse["pages"],
    totalPages: pages.length,
    generationMode: "ai",
    freeChanceLabel: "",
  } as GenerateResponse;
}

const noTemporaryAssets = async () => null;

beforeEach(async () => {
  dataRoot = await mkdtemp(path.join(os.tmpdir(), "storybloom-story-store-"));
  vi.stubEnv("STORYBLOOM_DATA_DIR", dataRoot);
  vi.stubEnv("STORYBLOOM_DB_PATH", path.join(dataRoot, "db", "test.sqlite"));
  vi.stubEnv("STORYBLOOM_MEDIA_DIR", path.join(dataRoot, "media"));
});

afterEach(async () => {
  const sqlite = await import("@/lib/db/sqlite");
  sqlite.closeDatabase();
  vi.unstubAllEnvs();
  await rm(dataRoot, { recursive: true, force: true });
});

describe("story store", () => {
  it("archives data-URI pages as webp files and serves them through the media route", async () => {
    const { store } = await loadStore();
    const image = await pngDataUri();
    const saved = await store.saveStory(
      "user-a",
      {
        result: makeResult("story-1", [
          { imageUrl: image, imageStatus: "complete" },
          { imageUrl: image, imageStatus: "complete" },
        ]),
      },
      noTemporaryAssets,
    );

    expect(saved.status).toBe("complete");
    expect(saved.imageProgress).toEqual({ complete: 2, total: 2 });
    expect(saved.result.pages[0].imageUrl).toBe(
      `/api/media/story-archive/user-a/${saved.id}/page-01.webp`,
    );
    const files = await readdir(
      path.join(dataRoot, "media", "story-archive", "user-a", saved.id),
    );
    expect(files.sort()).toEqual(["page-01.webp", "page-02.webp"]);
    const meta = await sharp(
      await readFile(
        path.join(dataRoot, "media", "story-archive", "user-a", saved.id, "page-01.webp"),
      ),
    ).metadata();
    expect(meta.format).toBe("webp");
  });

  it("reads temporary generation assets through the provided reader", async () => {
    const { store } = await loadStore();
    const image = await pngDataUri();
    const bytes = Buffer.from(image.split(",")[1], "base64");
    const assetId = "A".repeat(32);
    const reader = vi.fn(async (id: string) =>
      id === assetId ? { bytes, contentType: "image/png" } : null,
    );

    const saved = await store.saveStory(
      "user-a",
      {
        result: makeResult("story-temp", [
          { imageUrl: `/api/story-assets/${assetId}`, imageStatus: "complete" },
        ]),
      },
      reader,
    );

    expect(reader).toHaveBeenCalledWith(assetId);
    expect(saved.result.pages[0].imageUrl).toMatch(/page-01\.webp$/);
  });

  it("drops unreadable or demo images and puts the page back to pending", async () => {
    const { store } = await loadStore();
    const saved = await store.saveStory(
      "user-a",
      {
        result: makeResult("story-demo", [
          {
            imageUrl: "data:image/svg+xml,StoryBloom%20Demo",
            imageStatus: "complete",
          },
          { imageUrl: `/api/story-assets/${"B".repeat(32)}`, imageStatus: "complete" },
        ]),
      },
      noTemporaryAssets,
    );

    expect(saved.result.pages.map((page) => page.imageStatus)).toEqual([
      "pending",
      "pending",
    ]);
    expect(saved.result.pages.every((page) => !page.imageUrl)).toBe(true);
    expect(saved.status).toBe("generating");
  });

  it("isolates stories by owner", async () => {
    const { store } = await loadStore();
    const saved = await store.saveStory(
      "user-a",
      { result: makeResult("story-owned", [{}]) },
      noTemporaryAssets,
    );

    expect(store.listStories("user-b")).toEqual([]);
    expect(store.getStory("user-b", saved.id)).toBeNull();
    expect(() => store.renameStory("user-b", saved.id, "x")).toThrow(
      store.StoryStoreError,
    );
    await expect(store.removeStory("user-b", saved.id)).resolves.toBe(false);
    expect(store.getStory("user-a", saved.id)).not.toBeNull();
  });

  it("upserts by client story id and keeps a complete book from being downgraded", async () => {
    const { store } = await loadStore();
    const image = await pngDataUri();
    const complete = await store.saveStory(
      "user-a",
      {
        result: makeResult("story-upsert", [
          { imageUrl: image, imageStatus: "complete" },
        ]),
      },
      noTemporaryAssets,
    );

    const downgraded = await store.saveStory(
      "user-a",
      { result: makeResult("story-upsert", [{ imageStatus: "pending" }]) },
      noTemporaryAssets,
    );

    expect(downgraded.id).toBe(complete.id);
    expect(downgraded.status).toBe("complete");
    expect(store.listStories("user-a")).toHaveLength(1);
  });

  it("re-saving a loaded book keeps its archived files without re-encoding", async () => {
    const { store } = await loadStore();
    const image = await pngDataUri();
    const first = await store.saveStory(
      "user-a",
      {
        result: makeResult("story-resave", [
          { imageUrl: image, imageStatus: "complete" },
        ]),
      },
      noTemporaryAssets,
    );
    const filePath = path.join(
      dataRoot,
      "media",
      "story-archive",
      "user-a",
      first.id,
      "page-01.webp",
    );
    const before = (await stat(filePath)).mtimeMs;

    const second = await store.saveStory(
      "user-a",
      { result: { ...first.result, coverTitle: "新名字" } },
      noTemporaryAssets,
    );

    expect(second.result.pages[0].imageUrl).toBe(first.result.pages[0].imageUrl);
    expect((await stat(filePath)).mtimeMs).toBe(before);
  });

  it("renames and deletes, removing the story's media directory", async () => {
    const { store, sqlite } = await loadStore();
    const image = await pngDataUri();
    const saved = await store.saveStory(
      "user-a",
      {
        result: makeResult("story-delete", [
          { imageUrl: image, imageStatus: "complete" },
        ]),
      },
      noTemporaryAssets,
    );

    const renamed = store.renameStory("user-a", saved.id, "  新书名  ");
    expect(renamed.result.coverTitle).toBe("新书名");
    expect(store.getStory("user-a", saved.id)?.result.coverTitle).toBe("新书名");
    expect(() => store.renameStory("user-a", saved.id, "   ")).toThrow(
      store.StoryStoreError,
    );

    await expect(store.removeStory("user-a", saved.id)).resolves.toBe(true);
    expect(store.getStory("user-a", saved.id)).toBeNull();
    const assetRows = sqlite
      .getDatabase()
      .prepare("SELECT COUNT(*) AS count FROM story_assets WHERE story_id = ?")
      .get(saved.id) as { count: number };
    expect(assetRows.count).toBe(0);
    await expect(
      stat(path.join(dataRoot, "media", "story-archive", "user-a", saved.id)),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });
});