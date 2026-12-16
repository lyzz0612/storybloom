import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDatabase, getDatabase } from "@/lib/db/sqlite";
import { createDraft, createDraftFromBook, updateDraft } from "@/lib/drafts/draft-store";
import { currentRevision } from "@/lib/drafts/draft-model";
import { deleteBook, getBook, listBooks, publishDraft } from "@/lib/books/book-publish-store";
import { createBookCategory } from "@/lib/books/book-category-store";
import { listPublicBooks, publishBook, setBookPublic } from "@/lib/books/book-store";
import { POST } from "@/app/api/drafts/[id]/publish/route";
import { DELETE, PATCH } from "@/app/api/books/[id]/route";
import { GET as publicAsset } from "@/app/api/public-books/[id]/[asset]/route";
import { GET as progress, PUT as remember } from "@/app/api/reading-progress/route";
import { createUser } from "@/lib/auth/users";
import { SESSION_COOKIE, signIn } from "@/lib/auth/session";

let root: string;
const owner = "user-a";

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "storybloom-publish-"));
  vi.stubEnv("STORYBLOOM_DATA_DIR", root);
  vi.stubEnv("STORYBLOOM_DB_PATH", path.join(root, "db", "test.sqlite"));
  vi.stubEnv("STORYBLOOM_MEDIA_DIR", path.join(root, "media"));
});

afterEach(async () => {
  closeDatabase();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

async function illustratedDraft(innerTexts: string[] = ["出发了"]) {
  const draft = createDraft(owner, { title: "小船", innerTexts })!;
  const png = await sharp({ create: { width: 3, height: 3, channels: 3, background: "red" } }).png().toBuffer();
  const pages = currentRevision(draft).pages.map(page => ({
    ...page, imageStatus: "complete" as const, imageUrl: `data:image/png;base64,${png.toString("base64")}`,
  }));
  return updateDraft(owner, draft.id, { pages })!;
}

describe("published book snapshots", () => {
  it("keeps reading position owner-scoped across restarts and removes it with the book", async () => {
    const login = { username: "reader", password: "TestReading123" };
    const user = await createUser(login);
    const session = await signIn(login.username, login.password);
    const draft = await illustratedDraft();
    const book = await publishDraft(owner, draft.id);
    const headers = { cookie: `${SESSION_COOKIE}=${session!.token}` };
    const url = "http://localhost/api/reading-progress";
    const save = (page: number) => remember(new Request(url, { method: "PUT", headers, body: JSON.stringify({ bookId: book.id, page }) }));
    const read = () => progress(new Request(url, { headers })).then(r => r.json());
    expect((await progress(new Request(url))).status).toBe(401);
    expect((await save(1)).status).toBe(404);
    getDatabase().prepare("UPDATE books SET user_id=? WHERE id=?").run(user.id, book.id);
    expect((await save(3)).status).toBe(400);
    expect((await save(1)).status).toBe(200);
    closeDatabase();
    expect(await read()).toMatchObject({ progress: [{ bookId: book.id, page: 1, percent: 50, completed: false }] });
    await save(2);
    expect(await read()).toMatchObject({ progress: [{ page: 2, completed: true }] });
    await deleteBook(user.id, book.id);
    expect(await read()).toEqual({ progress: [] });
    expect(getDatabase().prepare("SELECT COUNT(*) FROM reading_progress").pluck().get()).toBe(0);
  });

  it("flushes just the edited text without reverting the illustration or another page", async () => {
    const draft = await illustratedDraft();
    const original = currentRevision(draft).pages;
    const patched = updateDraft(owner, draft.id, { pageTexts: [{ id: original[1].id, text: "到家了", description: "港湾" }] })!;
    const pages = currentRevision(patched).pages;
    expect(pages[0]).toEqual(original[0]);
    expect(pages[1]).toEqual({ ...original[1], text: "到家了", description: "港湾" });
  });
  it("re-exports one draft into the book it already produced and drops pages that no longer exist", async () => {
    const draft = await illustratedDraft(["出发了", "到岸了"]);
    const original = await publishDraft(owner, draft.id);
    const dir = path.join(root, "media", "books", owner, original.id);
    expect((await readdir(dir)).sort()).toEqual([
      "back.webp", "characters.json", "cover.webp", "page-01.webp", "page-02.webp", "story.txt",
    ]);
    expect(original.pageCount).toBe(2);

    // The family deletes the second inner page before exporting again.
    const pages = currentRevision(draft).pages
      .filter(page => page.page !== 2)
      .map(page => (page.kind === "back" ? { ...page, page: 2 } : page));
    updateDraft(owner, draft.id, { pages });

    const next = await publishDraft(owner, draft.id);
    expect(next.id).toBe(original.id);
    expect(next.pageCount).toBe(1);
    expect(next.publishedAt).toBe(original.publishedAt);
    expect(listBooks(owner)).toHaveLength(1);
    // The whole directory was replaced: no orphan page 02 and a fresh story.txt.
    expect((await readdir(dir)).sort()).toEqual([
      "back.webp", "characters.json", "cover.webp", "page-01.webp", "story.txt",
    ]);
    const rewritten = getBook(owner, original.id)!;
    expect(rewritten.pages.map(page => [page.kind, page.page])).toEqual([
      ["cover", 0], ["inner", 1], ["back", 2],
    ]);
    expect(rewritten.pages[1].imageUrl).toContain("/page-01.webp");
  });

  it("keeps the id, public flag, category and reading progress when re-exporting", async () => {
    const draft = await illustratedDraft();
    const original = await publishDraft(owner, draft.id);
    setBookPublic(owner, original.id, true);
    const category = createBookCategory(owner, "睡前")!;
    getDatabase().prepare("UPDATE books SET category_id = ? WHERE id = ?").run(category.id, original.id);
    getDatabase().prepare(
      `INSERT INTO reading_progress (user_id, content_type, content_id, progress_percent, last_page, updated_at)
       VALUES (?, 'book', ?, 50, 2, ?)`,
    ).run(owner, original.id, new Date().toISOString());

    const pages = currentRevision(draft).pages;
    pages[1].text = "回家了";
    updateDraft(owner, draft.id, { pages });

    const next = await publishDraft(owner, draft.id);
    expect(next.id).toBe(original.id);
    expect(next.pages[1].text).toBe("回家了");
    expect(next.isPublic).toBe(true);
    expect(next.category).toBe("睡前");
    expect(next.createdAt).toBe(original.createdAt);
    expect(next.publishedAt).toBe(original.publishedAt);
    expect(listPublicBooks().map(book => book.id)).toEqual([original.id]);
    expect(
      getDatabase().prepare("SELECT content_id, last_page FROM reading_progress WHERE content_type = 'book'").all(),
    ).toEqual([{ content_id: original.id, last_page: 2 }]);
  });

  it("only overwrites a book the same owner published", async () => {
    const original = await publishDraft(owner, (await illustratedDraft()).id);
    const input = { ...original, bookId: original.id, title: "另一版" };
    await expect(publishBook("user-b", input)).rejects.toMatchObject({ code: "BOOK_NOT_FOUND" });
    const updated = await publishBook(owner, input);
    expect(updated.id).toBe(original.id);
    expect(updated.title).toBe("另一版");
    expect(listBooks(owner)).toHaveLength(1);
    expect(getBook("user-b", original.id)).toBeNull();
  });

  it("isolates owners and deletes only the selected snapshot, even on retry", async () => {
    const draft = await illustratedDraft();
    await expect(publishDraft("user-b", draft.id)).rejects.toMatchObject({ code: "BOOK_NOT_FOUND" });
    const book = await publishDraft(owner, draft.id);
    expect(getBook("user-b", book.id)).toBeNull();
    expect(listBooks("user-b")).toEqual([]);
    await deleteBook("user-b", book.id);
    const copy = (await createDraftFromBook(owner, book.id))!;
    updateDraft(owner, copy.id, { title: "副本" });
    expect(getBook(owner, book.id)).toEqual(book);
    await deleteBook(owner, book.id);
    await deleteBook(owner, book.id);
    expect(await readdir(path.join(root, "media", "books", owner))).toEqual([]);
    expect(getBook(owner, book.id)).toBeNull();
    expect((await publishDraft(owner, copy.id)).title).toBe("副本");
  });

  it("rejects incomplete or corrupt images without persisting a partial book", async () => {
    const draft = createDraft(owner, { innerTexts: ["测试"] })!;
    await expect(publishDraft(owner, draft.id)).rejects.toMatchObject({ code: "BOOK_INPUT_INVALID" });
    const pages = currentRevision(draft).pages.map(page => ({
      ...page, imageStatus: "complete" as const, imageUrl: "data:image/png;base64,AAAA",
    }));
    updateDraft(owner, draft.id, { pages });
    await expect(publishDraft(owner, draft.id)).rejects.toMatchObject({ code: "BOOK_INPUT_INVALID" });
    expect(listBooks(owner)).toEqual([]);
  });

  it("removes staged media if the database rejects the insert", async () => {
    const draft = await illustratedDraft();
    getDatabase().exec("CREATE TRIGGER refuse BEFORE INSERT ON books BEGIN SELECT RAISE(ABORT, 'blocked'); END");
    await expect(publishDraft(owner, draft.id)).rejects.toThrow("blocked");
    expect(await readdir(path.join(root, "media", "books", owner))).toEqual([]);
    expect(listBooks(owner)).toEqual([]);
  });

  it("rejects anonymous publish and delete requests", async () => {
    const request = new NextRequest("http://localhost/api/books/test");
    const context = { params: Promise.resolve({ id: "test" }) };
    expect((await POST(request, context)).status).toBe(401);
    expect((await DELETE(request, context)).status).toBe(401);
  });

  it("shares a book on the home page until the owner turns it private again", async () => {
    const first = await publishDraft(owner, (await illustratedDraft()).id);
    const second = await publishDraft(owner, (await illustratedDraft()).id);
    expect(first.isPublic).toBe(false);
    expect(listPublicBooks()).toEqual([]);

    setBookPublic(owner, first.id, true);
    setBookPublic(owner, second.id, true);
    const shared = listPublicBooks();
    expect(new Set(shared.map(book => book.id))).toEqual(new Set([first.id, second.id]));
    const preview = shared.find(book => book.id === first.id)!;
    expect(preview).toMatchObject({ id: first.id, title: "小船", pageCount: 1 });
    expect(preview.pages.map(page => page.imageUrl)).toEqual([
      `/api/public-books/${first.id}/cover.webp`,
      `/api/public-books/${first.id}/page-01.webp`,
      `/api/public-books/${first.id}/back.webp`,
    ]);
    expect(listBooks(owner).find(book => book.id === first.id)?.isPublic).toBe(true);

    expect(setBookPublic("user-b", first.id, true)).toBeNull();
    expect(listPublicBooks()).toHaveLength(2);
    setBookPublic(owner, first.id, false);
    expect(listPublicBooks().map(book => book.id)).toEqual([second.id]);
  });

  it("serves a shared book's images without a session and closes them again", async () => {
    const book = await publishDraft(owner, (await illustratedDraft()).id);
    const context = { params: Promise.resolve({ id: book.id, asset: "cover.webp" }) };
    const anon = () => new Request(`http://localhost/api/public-books/${book.id}/cover.webp`);
    expect((await publicAsset(anon(), context)).status).toBe(404);

    setBookPublic(owner, book.id, true);
    const response = await publicAsset(anon(), context);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/webp");
    expect((await publicAsset(anon(), { params: Promise.resolve({ id: book.id, asset: "story.txt" }) })).status).toBe(404);

    setBookPublic(owner, book.id, false);
    expect((await publicAsset(anon(), context)).status).toBe(404);
  });

  it("lets only the signed-in owner change the public flag through the API", async () => {
    const ownerLogin = { username: "sharer", password: "TestSharing123" };
    const user = await createUser(ownerLogin);
    const session = await signIn(ownerLogin.username, ownerLogin.password);
    const book = await publishBook(user.id, {
      title: "公开测试",
      style: "watercolor",
      pages: [
        { kind: "cover", page: 0, text: "封面" },
        { kind: "inner", page: 1, text: "内页" },
        { kind: "back", page: 2, text: "封底" },
      ],
      characters: [],
    });
    const url = `http://localhost/api/books/${book.id}`;
    const context = { params: Promise.resolve({ id: book.id }) };
    const patch = (cookie?: string) => new NextRequest(url, {
      method: "PATCH",
      headers: cookie ? { cookie } : {},
      body: JSON.stringify({ public: true }),
    });

    expect((await PATCH(patch(), context)).status).toBe(401);
    const response = await PATCH(patch(`${SESSION_COOKIE}=${session!.token}`), context);
    expect(response.status).toBe(200);
    expect((await response.json()).book.isPublic).toBe(true);
    expect((await PATCH(new NextRequest(url, {
      method: "PATCH",
      headers: { cookie: `${SESSION_COOKIE}=${session!.token}` },
      body: JSON.stringify({ public: "yes" }),
    }), context)).status).toBe(400);
    expect(listPublicBooks().map(item => item.id)).toEqual([book.id]);
  });

});
