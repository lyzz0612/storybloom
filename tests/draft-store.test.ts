import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDatabase, getDatabase } from "@/lib/db/sqlite";
import { getBook, publishBook } from "@/lib/books/book-store";
import { publishDraft } from "@/lib/books/book-publish-store";
import {
  deleteLayoutPreset,
  deleteStylePreset,
  updateLayoutPreset,
  updateStylePreset,
} from "@/lib/book-style-presets";
import { readMediaObject, removeMediaDirectory, writeMediaObject } from "@/lib/media/media-store";
import { applyDraftRevisionPatch, createDraft, createDraftFromBook, deleteDraft, DraftStoreError, getDraft, listDrafts, updateDraft } from "@/lib/drafts/draft-store";
import { countInnerPages, DRAFT_AUTO_REVISION_LIMIT } from "@/lib/drafts/draft-model";
import { presentDraft } from "@/lib/drafts/draft-present";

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

  it("autosaves the latest revision, snapshots on demand and restores without rewriting history", () => {
    const draft = createDraft("alice", seed)!;
    const pages = draft.pages;
    pages[1].text = "新文字";
    const saved = updateDraft("alice", draft.id, { pages })!;
    expect(saved.revisions).toHaveLength(1);
    expect(saved.pages[1].text).toBe("新文字");

    const snapshot = applyDraftRevisionPatch("alice", draft.id, { action: "snapshot", label: "初稿" })!;
    expect(snapshot.created).toBe(true);
    expect(snapshot.draft.revisions.at(-1)).toMatchObject({ revision: 2, label: "初稿", pinned: false });
    expect(snapshot.draft.revisions[0].meta).toMatchObject({ title: "星星" });

    pages[1].text = "再改";
    updateDraft("alice", draft.id, { pages });
    const restored = applyDraftRevisionPatch("alice", draft.id, { action: "restore", revision: 1 })!;
    expect(restored.draft.revisions.map(r => r.pages[1].text)).toEqual(["月亮", "新文字", "月亮"]);
    expect(restored.draft.pages[1].text).toBe("月亮");
    expect(getDatabase().prepare("SELECT text FROM draft_pages WHERE page = 1").get()).toEqual({ text: "月亮" });

    // 回滚的内容与上一版一致时不再追加版本，避免历史被空版本挤占。
    const merged = applyDraftRevisionPatch("alice", draft.id, { action: "snapshot" })!;
    expect(merged.created).toBe(false);

    for (let i = 0; i < DRAFT_AUTO_REVISION_LIMIT; i++) {
      const next = getDraft("alice", draft.id)!.pages.map(page =>
        page.page === 1 ? { ...page, text: `第${i}版` } : page);
      updateDraft("alice", draft.id, { pages: next });
      applyDraftRevisionPatch("alice", draft.id, { action: "snapshot" });
    }
    expect(getDraft("alice", draft.id)?.revisions).toHaveLength(DRAFT_AUTO_REVISION_LIMIT);
    expect(() => applyDraftRevisionPatch("alice", draft.id, { action: "restore", revision: 1 })).toThrow(DraftStoreError);
  });

  it("keeps pinned versions outside the automatic window and rolls style back with them", () => {
    const draft = createDraft("alice", seed)!;
    const pages = draft.pages.map(page =>
      page.page === 1 ? { ...page, text: "第一稿" } : page);
    updateDraft("alice", draft.id, { pages, theme: "warm", summary: "初版简介" });
    const first = applyDraftRevisionPatch("alice", draft.id, { action: "snapshot", label: "定稿", pin: true })!;
    expect(first.created).toBe(true);
    const pinnedRevision = first.revision;
    expect(first.draft.revisions.at(-1)?.meta).toMatchObject({ theme: "warm", summary: "初版简介" });

    updateDraft("alice", draft.id, { theme: "night", summary: "新版简介" });
    for (let i = 0; i < DRAFT_AUTO_REVISION_LIMIT + 3; i++) {
      const next = getDraft("alice", draft.id)!.pages.map(page =>
        page.page === 1 ? { ...page, text: `第${i}轮` } : page);
      updateDraft("alice", draft.id, { pages: next });
      applyDraftRevisionPatch("alice", draft.id, { action: "snapshot" });
    }
    const churned = getDraft("alice", draft.id)!;
    expect(churned.revisions).toHaveLength(DRAFT_AUTO_REVISION_LIMIT + 1);
    expect(churned.revisions.find(r => r.revision === pinnedRevision)?.label).toBe("定稿");

    const restored = applyDraftRevisionPatch("alice", draft.id, { action: "restore", revision: pinnedRevision })!;
    expect(restored.draft).toMatchObject({ theme: "warm", summary: "初版简介" });
    expect(restored.draft.revisions.at(-1)?.label).toBeUndefined();
    expect(restored.draft.revisions.at(-1)?.pinned).toBe(false);
  });

  it("rejects renaming a missing version and deleting the current one", () => {
    const draft = createDraft("alice", seed)!;
    expect(() => applyDraftRevisionPatch("alice", draft.id, { action: "rename", revision: 9, label: "x" }))
      .toThrow(DraftStoreError);
    expect(() => applyDraftRevisionPatch("alice", draft.id, { action: "delete", revision: 1 }))
      .toThrow(DraftStoreError);
  });

  it("persists per-page character selections through partial autosaves", () => {
    const draft = createDraft("alice", seed)!;
    updateDraft("alice", draft.id, {
      characters: [
        { id: "char_child", name: "小满", role: "child", source: "manual" },
        { id: "char_mom", name: "妈妈", role: "parent", source: "manual" },
      ],
    });
    const page = draft.pages[1];
    const saved = updateDraft("alice", draft.id, {
      pageTexts: [{ id: page.id, text: page.text, description: page.description, characterIds: ["char_mom"] }],
    })!;

    expect(saved.pages[1].characterIds).toEqual(["char_mom"]);
    expect(getDraft("alice", draft.id)!.pages[1].characterIds).toEqual(["char_mom"]);
    expect(saved.pages[0].characterIds).toEqual([]);
  });

  it("rejects unsafe image references and invalid page data without modifying the draft", () => {
    const draft = createDraft("alice", seed)!;
    const pages = draft.pages;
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
      pages: source.pages.map(p => ({ ...p, imageUrl })),
    });
    expect(await createDraftFromBook("bob", book.id)).toBeNull();
    const copy = (await createDraftFromBook("alice", book.id))!;
    expect(copy.characters[0].name).toBe("小满");
    expect(copy.pages.every(page =>
      page.characterIds?.length === 1 && page.characterIds[0] === copy.characters[0].id)).toBe(true);
    expect(copy.style).toBe("fairytale");
    updateDraft("alice", copy.id, { title: "副本" });
    expect(getBook("alice", book.id)).toEqual(book);
    await removeMediaDirectory("books", `alice/${book.id}`);
    const saved = getDraft("alice", copy.id)!;
    const urls = saved.pages.map((page) => page.imageUrl);
    expect(urls.every((url) => url?.startsWith(`/api/media/drafts/alice/${copy.id}/`))).toBe(true);
    const storedPath = decodeURIComponent(urls[0]!.slice("/api/media/drafts/".length));
    expect((await readMediaObject("drafts", storedPath))?.data.length).toBeGreaterThan(0);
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

  it("persists theme, summary and isbn through draft, publish and derived drafts", async () => {
    const draft = createDraft("alice", {
      ...seed, theme: "night", summary: "封面简介", isbn: "978-0-000",
    })!;
    expect(draft).toMatchObject({ theme: "night", summary: "封面简介", isbn: "978-0-000" });
    const bytes = await sharp({ create: { width: 4, height: 4, channels: 3, background: "#fff" } }).png().toBuffer();
    const imageUrl = `data:image/png;base64,${bytes.toString("base64")}`;
    const pages = draft.pages.map((page) => ({
      ...page, imageStatus: "complete" as const, imageUrl,
    }));
    const saved = updateDraft("alice", draft.id, { pages, theme: "warm", summary: "新简介", isbn: "" })!;
    expect(saved).toMatchObject({ theme: "warm", summary: "新简介", isbn: "" });
    expect(getDraft("alice", draft.id)).toMatchObject({ theme: "warm", summary: "新简介", isbn: "" });
    const book = await publishDraft("alice", draft.id);
    expect(book).toMatchObject({ theme: "warm", summary: "新简介", isbn: "" });
    const copy = (await createDraftFromBook("alice", book.id))!;
    expect(copy).toMatchObject({ theme: "warm", summary: "新简介", isbn: "" });
  });

  it("validates preset ids on save and falls back on read after a preset is deleted", () => {
    expect(() => createDraft("alice", { ...seed, theme: "missing" as never })).toThrow(DraftStoreError);
    const draft = createDraft("alice", { ...seed, theme: "warm" })!;
    expect(draft.theme).toBe("warm");
    expect(() => updateDraft("alice", draft.id, { theme: "missing" as never })).toThrow(DraftStoreError);
    expect(() => updateDraft("alice", draft.id, { theme: "night" })).not.toThrow();
    updateDraft("alice", draft.id, { theme: "warm" });
    deleteLayoutPreset("warm");
    const reopened = getDraft("alice", draft.id)!;
    expect(reopened.theme).toBe("warm");
    expect(presentDraft(reopened).layoutStyle.paper).toBe("#ffffff");
  });

  it("seeds a new draft from the latest preset references and falls back when they were deleted", async () => {
    const source = createDraft("alice", { ...seed, theme: "warm" })!;
    const book = await publishBook("alice", {
      title: seed.title, style: "cartoon", theme: "warm", characters: [],
      pages: source.pages.map(({ kind, page, text }) => ({ kind, page, text })),
    });
    updateLayoutPreset({
      id: "warm", name: "暖纸", paper: "#010203", ink: "#000000", accent: "#000000", font: "sans",
      sizes: { body: 14, coverTitle: 34, coverSummary: 11, backText: 15, brand: 10 },
    });
    updateStylePreset({ id: "cartoon", name: "卡通", spine: "s", styleLock: "l", palette: "p" });
    const latest = (await createDraftFromBook("alice", book.id))!;
    expect(latest).toMatchObject({ theme: "warm", style: "cartoon" });
    expect(presentDraft(latest).layoutStyle.paper).toBe("#010203");

    deleteLayoutPreset("warm");
    deleteStylePreset("cartoon");
    const fallback = (await createDraftFromBook("alice", book.id))!;
    expect(fallback).toMatchObject({ theme: "default", style: "watercolor" });
    expect(getBook("alice", book.id)!.layoutStyle.paper).toBe("#faf7ef");
  });

  it("keeps character reference images through publish and derived drafts", async () => {
    const draft = createDraft("alice", { ...seed })!;
    const referenceImage = {
      bucket: "character-references",
      path: `alice/${draft.id}/char_1.webp`,
      source: "generated" as const,
    };
    const characters = [{
      id: "char_1", name: "小满", role: "child" as const, source: "story" as const,
      appearance: "短发", referenceImage,
    }];
    updateDraft("alice", draft.id, { characters });
    const bytes = await sharp({ create: { width: 4, height: 4, channels: 3, background: "#fff" } }).png().toBuffer();
    const pages = getDraft("alice", draft.id)!.pages.map((page) => ({
      ...page, imageStatus: "complete" as const, imageUrl: `data:image/png;base64,${bytes.toString("base64")}`,
    }));
    updateDraft("alice", draft.id, { pages });
    const book = await publishDraft("alice", draft.id);
    expect(book.characters[0].referenceImage).toEqual(referenceImage);
    const copy = (await createDraftFromBook("alice", book.id))!;
    expect(copy.characters[0].referenceImage).toEqual(referenceImage);
    expect(copy.characters[0].familyCharacterId).toBeUndefined();
  });

  it("deletes an uploaded character reference once the character leaves the cast", async () => {
    const draft = createDraft("alice", { ...seed })!;
    const path = `alice/${draft.id}/char_1-abc123.webp`;
    await writeMediaObject({
      bucket: "character-references",
      path,
      data: Buffer.from("ref"),
      contentType: "image/webp",
    });
    const character = {
      id: "char_1", name: "小满", role: "child" as const, source: "story" as const,
      referenceImage: { bucket: "character-references", path, source: "uploaded" as const },
    };
    updateDraft("alice", draft.id, { characters: [character] });
    expect((await readMediaObject("character-references", path))?.byteSize).toBe(3);

    updateDraft("alice", draft.id, { characters: [] });
    await vi.waitFor(async () => {
      expect(await readMediaObject("character-references", path)).toBeNull();
    });
  });

  it("rejects a malformed character reference image", () => {    const draft = createDraft("alice", { ...seed })!;
    expect(() => updateDraft("alice", draft.id, {
      characters: [{
        id: "char_1", name: "小满", role: "child", source: "story",
        referenceImage: { bucket: "Bad Bucket", path: "../secret", source: "generated" },
      }],
    })).toThrow(DraftStoreError);
  });
});
