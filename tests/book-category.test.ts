import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDatabase } from "@/lib/db/sqlite";
import { createUser } from "@/lib/auth/users";
import { SESSION_COOKIE, signIn } from "@/lib/auth/session";
import {
  createBookCategory,
  deleteBookCategory,
  listBookCategories,
  renameBookCategory,
  setBookCategory,
} from "@/lib/books/book-category-store";
import { getBook, listBooks, listBooksByCategory, listPublicBooks, publishBook, setBookPublic } from "@/lib/books/book-store";
import { buildR2BookPackage } from "@/lib/books/book-export";
import { publishBookToR2 } from "@/lib/books/book-r2-publish";
import type { R2Config } from "@/lib/storage/r2-config";
import type { R2Sender } from "@/lib/storage/r2-upload";
import { GET as listCategoriesRoute, POST as createCategoryRoute } from "@/app/api/book-categories/route";
import { DELETE as deleteCategoryRoute, PATCH as renameCategoryRoute } from "@/app/api/book-categories/[id]/route";
import { PATCH as patchBookRoute } from "@/app/api/books/[id]/route";

let root: string;
const owner = "user-a";

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "storybloom-categories-"));
  vi.stubEnv("STORYBLOOM_DATA_DIR", root);
  vi.stubEnv("STORYBLOOM_DB_PATH", path.join(root, "db", "test.sqlite"));
  vi.stubEnv("STORYBLOOM_MEDIA_DIR", path.join(root, "media"));
});

afterEach(async () => {
  closeDatabase();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

async function createBook(userId = owner) {
  const png = await sharp({
    create: { width: 3, height: 3, channels: 3, background: "navy" },
  }).png().toBuffer();
  const imageUrl = `data:image/png;base64,${png.toString("base64")}`;
  return publishBook(userId, {
    title: "小船",
    style: "watercolor",
    pages: [
      { kind: "cover", page: 0, text: "封面", imageUrl },
      { kind: "inner", page: 1, text: "出发了", imageUrl },
      { kind: "back", page: 2, text: "封底", imageUrl },
    ],
    characters: [],
  });
}

async function signedInUser(username: string) {
  const login = { username, password: "TestCategory123" };
  const user = await createUser(login);
  const session = await signIn(login.username, login.password);
  return { user, cookie: `${SESSION_COOKIE}=${session!.token}` };
}

describe("book categories", () => {
  it("creates, lists and renames one owner's categories with book counts", async () => {
    const bedtime = createBookCategory(owner, "  睡前故事 ");
    expect(bedtime).toMatchObject({ name: "睡前故事", bookCount: 0 });
    createBookCategory(owner, "旅行");

    expect(listBookCategories(owner).map(item => [item.name, item.bookCount])).toEqual([
      ["睡前故事", 0],
      ["旅行", 0],
    ]);

    const renamed = renameBookCategory(owner, bedtime.id, "晚安故事");
    expect(renamed.name).toBe("晚安故事");
    expect(listBookCategories(owner).map(item => item.name)).toEqual(["晚安故事", "旅行"]);

    const book = await createBook();
    setBookCategory(owner, book.id, bedtime.id);
    expect(listBookCategories(owner).find(item => item.id === bedtime.id)?.bookCount).toBe(1);
  });

  it("keeps names unique per owner but shareable across owners", async () => {
    createBookCategory(owner, "睡前故事");
    expect(() => createBookCategory(owner, " 睡前故事 ")).toThrowError("这个分类名称已经用过了。");
    expect(() => createBookCategory(owner, "睡前故事")).toThrowError("这个分类名称已经用过了。");
    expect(createBookCategory("user-b", "睡前故事").name).toBe("睡前故事");

    const category = createBookCategory(owner, "旅行");
    expect(() => renameBookCategory(owner, category.id, "睡前故事")).toThrowError("这个分类名称已经用过了。");
    // Renaming to its own name is not a duplicate.
    expect(renameBookCategory(owner, category.id, "旅行").name).toBe("旅行");
  });

  it("rejects empty, over-long and unknown categories", () => {
    expect(() => createBookCategory(owner, "  ")).toThrowError(/分类名称需要/);
    expect(() => createBookCategory(owner, "长".repeat(21))).toThrowError(/分类名称需要/);
    expect(() => renameBookCategory(owner, "missing", "旅行")).toThrowError("没有找到这个分类。");
    expect(() => renameBookCategory("user-b", createBookCategory(owner, "旅行").id, "远行"))
      .toThrowError("没有找到这个分类。");
  });

  it("assigns one category per book and queries each shelf, including uncategorized", async () => {
    const category = createBookCategory(owner, "睡前故事");
    const first = await createBook();
    const second = await createBook();

    const updated = setBookCategory(owner, first.id, category.id)!;
    expect(updated).toMatchObject({ category: "睡前故事", categoryId: category.id });
    expect(getBook(owner, first.id)?.category).toBe("睡前故事");
    expect(listBooksByCategory(owner, category.id).map(book => book.id)).toEqual([first.id]);
    expect(listBooksByCategory(owner, null).map(book => book.id)).toEqual([second.id]);
    expect(listBooks(owner).map(book => book.category).sort()).toEqual(["", "睡前故事"]);

    // Renaming a category relabels its books because they reference the id.
    renameBookCategory(owner, category.id, "晚安故事");
    expect(getBook(owner, first.id)?.category).toBe("晚安故事");

    expect(setBookCategory(owner, first.id, null)?.category).toBe("");
    expect(listBooksByCategory(owner, category.id)).toEqual([]);
    expect(listBooksByCategory(owner, null).map(book => book.id).sort()).toEqual([first.id, second.id].sort());
  });

  it("never lets one owner use another owner's category", async () => {
    const category = createBookCategory(owner, "睡前故事");
    const foreign = createBookCategory("user-b", "别人的分类");
    const book = await createBook();

    expect(setBookCategory("user-b", book.id, category.id)).toBeNull();
    expect(() => setBookCategory(owner, book.id, foreign.id)).toThrowError("没有找到这个分类。");
    expect(() => setBookCategory(owner, book.id, "missing")).toThrowError("没有找到这个分类。");
    expect(listBookCategories("user-b").map(item => item.name)).toEqual(["别人的分类"]);
    expect(deleteBookCategory("user-b", category.id)).toBe(false);
  });

  it("deleting a category moves its books to uncategorized without deleting them", async () => {
    const category = createBookCategory(owner, "睡前故事");
    const keep = await createBook();
    const alsoMoves = await createBook();
    setBookCategory(owner, keep.id, category.id);
    setBookCategory(owner, alsoMoves.id, category.id);

    expect(deleteBookCategory(owner, category.id)).toBe(true);
    expect(deleteBookCategory(owner, category.id)).toBe(false);
    expect(listBookCategories(owner)).toEqual([]);

    const books = listBooks(owner);
    expect(books.map(book => book.id).sort()).toEqual([keep.id, alsoMoves.id].sort());
    expect(books.every(book => book.categoryId === null && book.category === "")).toBe(true);
    expect(listBooksByCategory(owner, null)).toHaveLength(2);
  });

  it("publishes the category name in book.json for R2 and the manual ZIP", async () => {
    const category = createBookCategory(owner, "睡前故事");
    const tagged = await createBook();
    setBookCategory(owner, tagged.id, category.id);
    const plain = await createBook();

    const taggedPackage = await buildR2BookPackage(owner, tagged.id);
    expect(JSON.parse(taggedPackage.bookJson.toString("utf8")).category).toBe("睡前故事");
    const plainPackage = await buildR2BookPackage(owner, plain.id);
    expect(JSON.parse(plainPackage.bookJson.toString("utf8")).category).toBe("");

    const config: R2Config = {
      endpoint: "https://account.r2.cloudflarestorage.com",
      bucket: "picture-book",
      accessKeyId: "access-key-id",
      secretAccessKey: "secret-access-key",
      directory: "picture-book/books",
    };
    const calls: Array<{ key: string; body: Uint8Array }> = [];
    const sender: R2Sender = async input => { calls.push(input); };
    await publishBookToR2(owner, tagged.id, {
      config,
      sender,
      lister: async () => [],
      deleter: async () => undefined,
    });
    const uploaded = calls.find(call => call.key.endsWith("book.json"))!;
    expect(JSON.parse(Buffer.from(uploaded.body).toString("utf8")).category).toBe("睡前故事");
  });

  it("carries the category into the public home shelf preview", async () => {
    const category = createBookCategory(owner, "睡前故事");
    const book = await createBook();
    setBookCategory(owner, book.id, category.id);
    setBookPublic(owner, book.id, true);

    expect(listPublicBooks()).toMatchObject([{ id: book.id, category: "睡前故事" }]);
    setBookCategory(owner, book.id, null);
    expect(listPublicBooks()[0].category).toBe("");
  });
});

describe("book category API", () => {
  it("authenticates every category request", async () => {
    const result = await listCategoriesRoute(new Request("http://localhost/api/book-categories"));
    expect(result.status).toBe(401);
  });

  it("creates, renames and deletes through the API and clears the book's category", async () => {
    const { user, cookie } = await signedInUser("categorizer");
    const headers = { cookie, "Content-Type": "application/json" };
    const url = "http://localhost/api/book-categories";

    const created = await createCategoryRoute(new Request(url, {
      method: "POST", headers, body: JSON.stringify({ name: "睡前故事" }),
    }));
    expect(created.status).toBe(200);
    const category = (await created.json()).category;
    expect(category.name).toBe("睡前故事");

    expect((await createCategoryRoute(new Request(url, {
      method: "POST", headers, body: JSON.stringify({ name: "睡前故事" }),
    }))).status).toBe(409);
    expect((await createCategoryRoute(new Request(url, {
      method: "POST", headers, body: JSON.stringify({ name: "" }),
    }))).status).toBe(400);

    const book = await createBook(user.id);
    const bookUrl = `http://localhost/api/books/${book.id}`;
    const context = { params: Promise.resolve({ id: book.id }) };
    const tagged = await patchBookRoute(new NextRequest(bookUrl, {
      method: "PATCH", headers, body: JSON.stringify({ categoryId: category.id }),
    }), context);
    expect(tagged.status).toBe(200);
    expect((await tagged.json()).book).toMatchObject({ category: "睡前故事", categoryId: category.id });

    expect((await patchBookRoute(new NextRequest(bookUrl, {
      method: "PATCH", headers, body: JSON.stringify({ categoryId: "missing" }),
    }), context)).status).toBe(404);
    expect((await patchBookRoute(new NextRequest(bookUrl, {
      method: "PATCH", headers, body: JSON.stringify({ categoryId: 3 }),
    }), context)).status).toBe(400);

    const renameUrl = `${url}/${category.id}`;
    const renamed = await renameCategoryRoute(new Request(renameUrl, {
      method: "PATCH", headers, body: JSON.stringify({ name: "晚安故事" }),
    }), { params: Promise.resolve({ id: category.id }) });
    expect((await renamed.json()).category.name).toBe("晚安故事");

    const listed = await listCategoriesRoute(new Request(url, { headers }));
    expect((await listed.json()).categories).toMatchObject([{ name: "晚安故事", bookCount: 1 }]);

    const removed = await deleteCategoryRoute(new Request(renameUrl, { method: "DELETE", headers }),
      { params: Promise.resolve({ id: category.id }) });
    expect(removed.status).toBe(200);
    expect(getBook(user.id, book.id)).toMatchObject({ category: "", categoryId: null });
    expect((await deleteCategoryRoute(new Request(renameUrl, { method: "DELETE", headers }),
      { params: Promise.resolve({ id: category.id }) })).status).toBe(404);
  });
});
