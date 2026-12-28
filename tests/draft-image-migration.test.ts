import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDatabase } from "@/lib/db/sqlite";
import { currentRevision } from "@/lib/drafts/draft-model";
import { createDraft, getDraft, updateDraft } from "@/lib/drafts/draft-store";
import { migrateDraftImagesToFiles } from "@/lib/drafts/draft-image-migration";
import { readMediaObject } from "@/lib/media/media-store";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "storybloom-draft-images-"));
  vi.stubEnv("STORYBLOOM_DATA_DIR", root);
  vi.stubEnv("STORYBLOOM_DB_PATH", path.join(root, "test.sqlite"));
  vi.stubEnv("STORYBLOOM_MEDIA_DIR", path.join(root, "media"));
});

afterEach(async () => {
  closeDatabase();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

describe("draft image migration", () => {
  it("moves base64 draft images into draft files and strips them from history", async () => {
    const draft = createDraft("alice", { title: "星星", innerTexts: ["月亮"] })!;
    const bytes = await sharp({ create: { width: 4, height: 4, channels: 3, background: "#fff" } }).png().toBuffer();
    const pages = currentRevision(draft).pages.map((page) => ({
      ...page,
      imageStatus: "complete" as const,
      imageUrl: `data:image/png;base64,${bytes.toString("base64")}`,
    }));
    updateDraft("alice", draft.id, { pages });

    expect(await migrateDraftImagesToFiles()).toBeGreaterThan(0);
    const saved = getDraft("alice", draft.id)!;
    for (const page of saved.pages) {
      expect(page.imageUrl?.startsWith(`/api/media/drafts/alice/${draft.id}/`)).toBe(true);
    }
    // 版本快照不再保存插画，历史不会把已删除的文件重新带回来。
    for (const revision of saved.revisions) {
      for (const page of revision.pages) expect(page.imageUrl).toBeUndefined();
    }
    const firstUrl = saved.pages[0].imageUrl!;
    const storedPath = decodeURIComponent(firstUrl.slice("/api/media/drafts/".length));
    expect((await readMediaObject("drafts", storedPath))?.data.length).toBeGreaterThan(0);
    expect(await migrateDraftImagesToFiles()).toBe(0);
  });
});
