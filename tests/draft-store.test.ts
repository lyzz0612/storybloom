import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDatabase, getDatabase } from "@/lib/db/sqlite";
import { getBook, publishBook } from "@/lib/books/book-store";
import { removeMediaDirectory } from "@/lib/media/media-store";
import { currentRevision, DRAFT_REVISION_LIMIT } from "@/lib/drafts/draft-model";
import {
  createDraft, createDraftFromBook, deleteDraft, DraftStoreError, getDraft, listDrafts, updateDraft,
} from "@/lib/drafts/draft-store";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "storybloom-drafts-"));
  vi.stubEnv("STORYBLOOM_DATA_DIR", root);
  vi.stubEnv("STORYBLOOM_DB_PATH", path.join(root, "test.sqlite"));
  vi.stubEnv("STORYBLOOM_MEDIA_DIR", path.join(root, "media"));
});

afterEach(async () => {
  closeDatabase();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

const seed = { title: "星星", innerTexts: ["月亮"] };

describe("draft store", () => {
  it("isolates owners, reuses a confirmed draft, and survives deletion of the story", () => {
    const db = getDatabase();
    db.prepare("INSERT INTO story_texts VALUES ('s', 'alice', '标题', '内容', 'written', '1', '1')").run();
    const input = { ...seed, storyId: "s" };
    const draft = createDraft("alice", input)!;
    expect(createDraft("bob", input)).toBeNull();
    expect(getDraft("bob", draft.id)).toBeNull();
    expect(updateDraft("bob", draft.id, { title: "修改" })).toBeNull();
    expect(deleteDraft("bob", draft.id)).toBe(false);
    expect(listDrafts("bob")).toEqual([]);
    const edited = updateDraft("alice", draft.id, { title: "新标题", style: "cartoon",
      characters: [{ id: "a", name: "咪咪", role: "pet", source: "manual" }] });
    expect(createDraft("alice", input)).toEqual(edited);
    db.prepare("DELETE FROM story_texts WHERE id = 's'").run();
    closeDatabase();
    expect(listDrafts("alice")).toEqual([edited]);
    expect(deleteDraft("alice", draft.id)).toBe(true);
    expect(getDatabase().prepare("SELECT * FROM draft_pages").all()).toEqual([]);
    expect(getDatabase().prepare("SELECT * FROM draft_revisions").all()).toEqual([]);
  });

  it("autosaves the latest revision and restores without rewriting history", () => {
    const draft = createDraft("alice", seed)!;
    const pages = currentRevision(draft).pages;
    updateDraft("alice", draft.id, { snapshot: true });
    pages[1].text = "新文字";
    pages[1].imageStatus = "failed";
    const saved = updateDraft("alice", draft.id, { pages })!;
    expect(saved.revisions).toHaveLength(2);
    expect(currentRevision(saved).pages).toEqual(pages);
    const restored = updateDraft("alice", draft.id, { restore: 1 })!;
    expect(restored.revisions.map(r => r.pages[1].text)).toEqual(["月亮", "新文字", "月亮"]);
    expect(getDatabase().prepare("SELECT text FROM draft_pages WHERE page = 1").get()).toEqual({ text: "月亮" });
    for (let i = 0; i < DRAFT_REVISION_LIMIT; i++) updateDraft("alice", draft.id, { snapshot: true });
    expect(getDraft("alice", draft.id)?.revisions).toHaveLength(DRAFT_REVISION_LIMIT);
    expect(() => updateDraft("alice", draft.id, { restore: 1 })).toThrow(DraftStoreError);
  });

  it("rejects unsafe image references and invalid page data without modifying the draft", () => {
    const draft = createDraft("alice", seed)!;
    const pages = currentRevision(draft).pages;
    expect(() => updateDraft("alice", draft.id, { pages: [pages[0]] })).toThrow(DraftStoreError);
    expect(() => updateDraft("alice", draft.id, { pages: pages.map(p => ({ ...p, imageUrl: "../secret" })) }))
      .toThrow(DraftStoreError);
    expect(getDraft("alice", draft.id)).toEqual(draft);
  });

  it("copies only owned book images and keeps them after the original files disappear", async () => {
    const bytes = await sharp({ create: { width: 4, height: 4, channels: 3, background: "#fff" } }).png().toBuffer();
    const imageUrl = `data:image/png;base64,${bytes.toString("base64")}`;
    const source = createDraft("alice", seed)!;
    const book = await publishBook("alice", {
      title: seed.title, style: "fairytale", characters: [{ role: "child", name: "小满" }],
      pages: currentRevision(source).pages.map(p => ({ ...p, imageUrl })),
    });
    expect(await createDraftFromBook("bob", book.id)).toBeNull();
    const copy = (await createDraftFromBook("alice", book.id))!;
    expect(copy.characters[0].name).toBe("小满");
    expect(copy.style).toBe("fairytale");
    updateDraft("alice", copy.id, { title: "副本" });
    expect(getBook("alice", book.id)).toEqual(book);
    await removeMediaDirectory("books", `alice/${book.id}`);
    const saved = getDraft("alice", copy.id)!;
    expect(currentRevision(saved).pages.every(p => p.imageUrl?.startsWith("data:image/webp;base64,"))).toBe(true);
    await expect(createDraftFromBook("alice", book.id)).rejects.toThrow(DraftStoreError);
    expect(listDrafts("alice")).toHaveLength(2);
  });

  it("rejects a forged stored image path without writing any draft", async () => {
    const pages = [{ page: 0, kind: "cover", text: "", imagePath: "bob/book/cover.webp" },
      { page: 1, kind: "inner", text: "文字" }, { page: 2, kind: "back", text: "" }];
    getDatabase().prepare(`INSERT INTO books (id,user_id,title,style,page_count,pages_snapshot,characters_snapshot,created_at,updated_at)
      VALUES ('book','alice','绘本','cartoon',1,?,'[]','1','1')`).run(JSON.stringify(pages));
    await expect(createDraftFromBook("alice", "book")).rejects.toThrow("路径无效");
    expect(listDrafts("alice")).toEqual([]);
  });
});
