import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

let dataRoot = "";
const USER = "11111111-1111-4111-8111-111111111111";
const OTHER = "33333333-3333-4333-8333-333333333333";
const CHARACTER = "22222222-2222-4222-8222-222222222222";

async function load() {
  vi.resetModules();
  return {
    sqlite: await import("@/lib/db/sqlite"),
    account: await import("@/lib/account/account-store"),
    family: await import("@/lib/family/family-store"),
    media: await import("@/lib/media/media-store"),
  };
}

beforeEach(async () => {
  dataRoot = await mkdtemp(path.join(os.tmpdir(), "storybloom-account-"));
  vi.stubEnv("STORYBLOOM_DATA_DIR", dataRoot);
  vi.stubEnv("STORYBLOOM_DB_PATH", path.join(dataRoot, "db", "test.sqlite"));
  vi.stubEnv("STORYBLOOM_MEDIA_DIR", path.join(dataRoot, "media"));
});

afterEach(async () => {
  (await import("@/lib/db/sqlite")).closeDatabase();
  vi.unstubAllEnvs();
  await rm(dataRoot, { recursive: true, force: true });
});

function insertStory(db: import("better-sqlite3").Database, id: string, userId: string) {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO stories (id, user_id, client_story_id, title, story_snapshot, status, created_at, updated_at)
     VALUES (?, ?, ?, '书', '{"storyId":"x"}', 'complete', ?, ?)`,
  ).run(id, userId, `c-${id}`, now, now);
}

async function seed() {
  const ctx = await load();
  const db = ctx.sqlite.getDatabase();
  insertStory(db, "s-mine", USER);
  insertStory(db, "s-other", OTHER);
  const { createStoryText } = await import("@/lib/stories/story-text-store");
  const { createDraft } = await import("@/lib/drafts/draft-store");
  const { createInspiration } = await import("@/lib/inspirations/inspiration-store");
  const story = createStoryText(USER, { text: "第一场雪" });
  createStoryText(OTHER, { text: "other-private-text" });
  createDraft(USER, { storyId: story.id, innerTexts: [story.text] });
  await createInspiration(USER, { childName: "星星", occurredOn: "2026-12-01", statement: "first-snow" });
  await ctx.media.writeMediaObject({ bucket: "story-archive", path: `${USER}/s-mine/page-01.webp`, data: Buffer.from("img") });
  await ctx.media.writeMediaObject({ bucket: "story-archive", path: `${OTHER}/s-other/page-01.webp`, data: Buffer.from("img") });
  await ctx.media.writeMediaObject({ bucket: "character-references", path: `${USER}/draft-1/char_1-aaaa.webp`, data: Buffer.from("ref") });
  await ctx.media.writeMediaObject({ bucket: "character-references", path: `${OTHER}/draft-2/char_1-bbbb.webp`, data: Buffer.from("ref") });
  await ctx.media.writeMediaObject({ bucket: "drafts", path: `${USER}/draft-1/page-01.webp`, data: Buffer.from("page") });
  await ctx.media.writeMediaObject({ bucket: "drafts", path: `${OTHER}/draft-2/page-01.webp`, data: Buffer.from("page") });
  ctx.family.upsertFamilyCharacter(USER, { id: CHARACTER, display_name: "妈妈", relationship: "妈妈", kind: "person" });
  return ctx;
}

describe("account store", () => {
  it("summarizes only the user's own content", async () => {
    const { account } = await seed();
    expect(account.summarizeAccount(USER)).toEqual({ inspirations: 1, stories: 1, drafts: 1, books: 0, characters: 1, voices: 0 });
    expect(account.summarizeAccount(OTHER)).toEqual({ inspirations: 0, stories: 1, drafts: 0, books: 0, characters: 0, voices: 0 });
  });

  it("exports account metadata, stories and the user's media only", async () => {
    const { account } = await seed();
    const result = await account.createAccountExportZip({ id: USER, username: "mama", displayName: null });
    expect(result.fileName).toMatch(/^storybloom-mama-\d{4}-\d{2}-\d{2}\.zip$/);
    const text = Buffer.from(await result.blob.arrayBuffer()).toString("latin1");
    expect(text).toContain("account.json");
    expect(text).toContain("stories/s-mine.json");
    expect(text).toContain(`media/story-archive/${USER}/s-mine/page-01.webp`);
    expect(text).toContain(`media/character-references/${USER}/draft-1/char_1-aaaa.webp`);
    expect(text).toContain(`media/drafts/${USER}/draft-1/page-01.webp`);
    expect(text).not.toContain("s-other");
    expect(text).not.toContain("char_1-bbbb.webp");
    expect(text).toContain("first-snow");
    expect(text).not.toContain("other-private-text");
  });

  it("deletes the user's content and files but leaves other users untouched", async () => {
    const { account, sqlite } = await seed();
    await account.deleteAccountContent(USER);
    expect(account.summarizeAccount(USER)).toEqual({ inspirations: 0, stories: 0, drafts: 0, books: 0, characters: 0, voices: 0 });
    expect(sqlite.getDatabase().prepare("SELECT count(*) FROM draft_pages").pluck().get()).toBe(0);
    expect(account.summarizeAccount(OTHER).stories).toBe(1);
    const left = (sqlite.getDatabase().prepare("SELECT id FROM stories").all() as Array<{ id: string }>).map((row) => row.id);
    expect(left).toEqual(["s-other"]);
    await expect(readdir(path.join(dataRoot, "media", "story-archive"))).resolves.toEqual([OTHER]);
    await expect(readdir(path.join(dataRoot, "media", "character-references"))).resolves.toEqual([OTHER]);
    await expect(readdir(path.join(dataRoot, "media", "drafts"))).resolves.toEqual([OTHER]);
  });
});
