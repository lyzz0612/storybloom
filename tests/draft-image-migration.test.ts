import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDatabase, getDatabase } from "@/lib/db/sqlite";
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
  it("moves live base64 images to files and strips every image field from revisions", async () => {
    const draft = createDraft("alice", { title: "星星", innerTexts: ["月亮"] })!;
    const bytes = await sharp({ create: { width: 4, height: 4, channels: 3, background: "#fff" } }).png().toBuffer();
    const pages = currentRevision(draft).pages.map((page) => ({
      ...page,
      imageStatus: "complete" as const,
      imageUrl: `data:image/png;base64,${bytes.toString("base64")}`,
    }));
    updateDraft("alice", draft.id, { pages });
    getDatabase().prepare("UPDATE draft_revisions SET pages_snapshot = ? WHERE draft_id = ?")
      .run(JSON.stringify(pages), draft.id);

    expect(await migrateDraftImagesToFiles()).toBeGreaterThan(0);
    const saved = getDraft("alice", draft.id)!;
    for (const revision of saved.revisions) {
      for (const page of revision.pages) {
        expect(page).not.toHaveProperty("imageUrl");
        expect(page).not.toHaveProperty("imageStatus");
        expect(page).not.toHaveProperty("imageJobId");
      }
    }
    const firstUrl = currentRevision(saved).pages[0].imageUrl!;
    expect(firstUrl.startsWith(`/api/media/drafts/alice/${draft.id}/`)).toBe(true);
    const storedPath = decodeURIComponent(firstUrl.slice("/api/media/drafts/".length));
    expect((await readMediaObject("drafts", storedPath))?.data.length).toBeGreaterThan(0);
    expect(await migrateDraftImagesToFiles()).toBe(0);
  });
});
