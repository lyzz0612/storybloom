import { mkdtemp, rm, utimes } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDatabase } from "@/lib/db/sqlite";
import { buildMediaUrl, listMediaObjects, writeMediaObject } from "@/lib/media/media-store";
import { createDraft, getDraft, updateDraft } from "@/lib/drafts/draft-store";
import { lastMediaSweep, sweepOrphanDraftMedia } from "@/lib/drafts/media-sweep";

let root: string;
const DAY = 24 * 60 * 60 * 1000;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "storybloom-media-sweep-"));
  vi.stubEnv("STORYBLOOM_DATA_DIR", root);
  vi.stubEnv("STORYBLOOM_DB_PATH", path.join(root, "test.sqlite"));
  vi.stubEnv("STORYBLOOM_MEDIA_DIR", path.join(root, "media"));
});

afterEach(async () => {
  closeDatabase();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

async function age(bucket: string, storagePath: string, days: number) {
  const when = new Date(Date.now() - days * DAY);
  await utimes(path.join(root, "media", bucket, storagePath), when, when);
}

const bytes = Buffer.from("image-bytes");

describe("orphan draft media sweep", () => {
  it("removes unreferenced old files and keeps everything else", async () => {
    const draft = createDraft("alice", { innerTexts: ["一"] })!;
    const referenced = `alice/${draft.id}/page-1-keep.webp`;
    const abandoned = `alice/${draft.id}/page-1-old.webp`;
    const fresh = `alice/${draft.id}/page-1-fresh.webp`;
    for (const storagePath of [referenced, abandoned, fresh]) {
      await writeMediaObject({ bucket: "drafts", path: storagePath, data: bytes, contentType: "image/webp" });
    }
    const pages = getDraft("alice", draft.id)!.pages.map((page) => page.page === 1
      ? { ...page, imageStatus: "complete" as const, imageUrl: buildMediaUrl("drafts", referenced) }
      : page);
    updateDraft("alice", draft.id, { pages });
    await age("drafts", referenced, 30);
    await age("drafts", abandoned, 30);

    const result = await sweepOrphanDraftMedia();

    expect(result.removed).toBe(1);
    const left = (await listMediaObjects("drafts")).map(file => file.path).sort();
    expect(left).toEqual([referenced, fresh].sort());
    expect(lastMediaSweep()).toMatchObject({ removed: 1 });
  });

  it("honours the configured grace period", async () => {
    const draft = createDraft("alice", { innerTexts: ["一"] })!;
    const abandoned = `alice/${draft.id}/page-1-old.webp`;
    await writeMediaObject({ bucket: "drafts", path: abandoned, data: bytes, contentType: "image/webp" });
    await age("drafts", abandoned, 3);

    vi.stubEnv("MEDIA_ORPHAN_GRACE_DAYS", "7");
    expect((await sweepOrphanDraftMedia()).removed).toBe(0);

    vi.stubEnv("MEDIA_ORPHAN_GRACE_DAYS", "2");
    expect((await sweepOrphanDraftMedia()).removed).toBe(1);
  });

  it("never touches other buckets", async () => {
    const published = `alice/book-1/page-1.webp`;
    await writeMediaObject({ bucket: "books", path: published, data: bytes, contentType: "image/webp" });
    await age("books", published, 60);

    expect((await sweepOrphanDraftMedia()).removed).toBe(0);
    expect((await listMediaObjects("books")).map(file => file.path)).toEqual([published]);
  });

  it("protects a file written before it is committed to a page", async () => {
    const draft = createDraft("alice", { innerTexts: ["一"] })!;
    const justWritten = `alice/${draft.id}/page-1-task.webp`;
    await writeMediaObject({ bucket: "drafts", path: justWritten, data: bytes, contentType: "image/webp" });

    expect((await sweepOrphanDraftMedia()).removed).toBe(0);
    expect((await listMediaObjects("drafts")).map(file => file.path)).toEqual([justWritten]);
  });
});
