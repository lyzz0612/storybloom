import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDatabase, getDatabase } from "@/lib/db/sqlite";
import { createUser } from "@/lib/auth/users";
import { SESSION_COOKIE, signIn } from "@/lib/auth/session";
import * as store from "@/lib/stories/story-text-store";
import * as collection from "@/app/api/story-texts/route";
import * as detail from "@/app/api/story-texts/[id]/route";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "story-texts-"));
  vi.stubEnv("STORYBLOOM_DATA_DIR", root);
  vi.stubEnv("STORYBLOOM_DB_PATH", path.join(root, "test.sqlite"));
});

afterEach(async () => {
  closeDatabase();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

describe("story texts", () => {
  it("normalizes and edits a standalone story without retaining inspiration data", () => {
    const db = getDatabase();
    db.exec(`INSERT INTO inspirations (id, user_id, child_name, child_key, occurred_on, statement, created_at, updated_at)
      VALUES ('moment', 'a', '小满', 'child', '2026-01-01', '下雪', 'now', 'now')`);
    const input = { text: " # 雪天\r\n正文 ", source: "generated" as const, inspirationId: "moment" };
    const story = store.createStoryText("a", input);
    expect(story).toMatchObject({ title: "雪天", text: "# 雪天\n正文", hasDraft: false });
    expect(db.prepare("SELECT * FROM story_texts").get()).not.toHaveProperty("inspiration_id");
    db.exec("DELETE FROM inspirations");
    closeDatabase();
    expect(store.getStoryText("a", story.id)).toEqual(story);
    store.saveStoryText("a", story.id, { title: "新标题" });
    expect(store.saveStoryText("a", story.id, { text: "新正文" })).toEqual({
      ...story, title: "新标题", text: "新正文", updatedAt: expect.any(String),
    });
  });

  it("accepts an unchanged derived title but rejects an oversized rename", () => {
    const story = store.createStoryText("a", { text: "长".repeat(60) });
    expect(store.saveStoryText("a", story.id, { title: story.title, text: "正文" })?.text).toBe("正文");
    expect(() => store.saveStoryText("a", story.id, { title: "新".repeat(41) })).toThrow();
  });

  it("reports a draft without deleting it when its story is removed", () => {
    const story = store.createStoryText("a", { text: "故事" });
    const db = getDatabase();
    db.prepare(`INSERT INTO drafts (id, user_id, story_id, title, style, created_at, updated_at)
      VALUES ('draft', 'a', ?, '草稿', 'watercolor', 'now', 'now')`).run(story.id);
    expect(store.listStoryTexts("a")[0].hasDraft).toBe(true);
    expect(store.deleteStoryText("a", story.id)).toBe(true);
    expect(db.prepare("SELECT story_id FROM drafts").get()).toEqual({ story_id: null });
  });

  it("requires a session for all five operations", async () => {
    const context = { params: Promise.resolve({ id: "missing" }) };
    for (const handler of [collection.GET, collection.POST, detail.GET, detail.PATCH, detail.DELETE]) {
      const response = await handler(new Request("http://localhost"), context);
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: expect.any(String) });
    }
  });

  it("scopes all reads and writes to the signed-in owner and validates input", async () => {
    const credentials = { username: "owner", password: "TestStory123" };
    await createUser(credentials);
    const session = await signIn(credentials.username, credentials.password);
    const request = (method: string, body?: unknown) => new Request("http://localhost/api/story-texts", {
      method, headers: { cookie: `${SESSION_COOKIE}=${session!.token}` }, body: JSON.stringify(body),
    });
    const other = store.createStoryText("other", { text: "别人的故事" });
    const foreign = { params: Promise.resolve({ id: other.id }) };
    expect((await detail.GET(request("GET"), foreign)).status).toBe(404);
    expect((await detail.PATCH(request("PATCH", { title: "改名" }), foreign)).status).toBe(404);
    expect((await detail.DELETE(request("DELETE"), foreign)).status).toBe(404);
    expect(store.getStoryText("other", other.id)).toEqual(other);
    for (const body of [null, { text: " " }, { text: "a".repeat(6001) }, { text: "b", source: "invalid" }]) {
      expect((await collection.POST(request("POST", body))).status).toBe(400);
    }
    const created = await collection.POST(request("POST", { userId: "other", text: "正文" }));
    const { story } = await created.json();
    const context = { params: Promise.resolve({ id: story.id }) };
    expect(await (await collection.GET(request("GET"))).json()).toEqual({ stories: [story] });
    expect(await (await detail.GET(request("GET"), context)).json()).toEqual({ story });
    expect((await detail.PATCH(request("PATCH", { text: "" }), context)).status).toBe(400);
    const changed = await detail.PATCH(request("PATCH", { title: "新标题" }), context);
    expect(await changed.json()).toMatchObject({ story: { title: "新标题", text: "正文" } });
    expect(await (await detail.DELETE(request("DELETE"), context)).json()).toEqual({ ok: true });
    expect((await detail.GET(request("GET"), context)).status).toBe(404);
  });
});
