import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/storage/r2-upload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/storage/r2-upload")>();
  return {
    ...actual,
    createR2Sender: () => async () => undefined,
    createR2PrefixLister: () => async () => [],
    createR2KeyDeleter: () => async () => undefined,
  };
});

let root: string;

beforeEach(async () => {
  vi.resetModules();
  root = await mkdtemp(path.join(os.tmpdir(), "storybloom-r2-api-"));
  vi.stubEnv("STORYBLOOM_DATA_DIR", root);
  vi.stubEnv("STORYBLOOM_DB_PATH", path.join(root, "db", "test.sqlite"));
  vi.stubEnv("STORYBLOOM_MEDIA_DIR", path.join(root, "media"));
  vi.stubEnv("STORYBLOOM_MASTER_KEY", "unit-test-master-key");
  vi.stubEnv("ADMIN_PASSWORD", "admin-pass-123");
  vi.stubEnv("ADMIN_COOKIE_SECRET", "cookie-secret-0123456789");
  vi.stubEnv("R2_ENDPOINT", "https://account.r2.cloudflarestorage.com");
  vi.stubEnv("R2_BUCKET", "picture-book");
  vi.stubEnv("R2_ACCESS_KEY_ID", "access-key-id");
  vi.stubEnv("R2_SECRET_ACCESS_KEY", "secret-access-key");
  vi.stubEnv("R2_DIRECTORY", "picture-book/books");
});

afterEach(async () => {
  (await import("@/lib/db/sqlite")).closeDatabase();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

async function seedBook() {
  const { createUser } = await import("@/lib/auth/users");
  const { publishBook } = await import("@/lib/books/book-store");
  const owner = await createUser({ username: "owner", password: "owner-pass-123" });
  const other = await createUser({ username: "other", password: "other-pass-123" });
  const png = await sharp({ create: { width: 3, height: 3, channels: 3, background: "red" } }).png().toBuffer();
  const imageUrl = `data:image/png;base64,${png.toString("base64")}`;
  const book = await publishBook(owner.id, {
    title: "小船",
    style: "watercolor",
    pages: [
      { kind: "cover", page: 0, text: "封面", imageUrl },
      { kind: "inner", page: 1, text: "出发了", imageUrl },
      { kind: "back", page: 2, text: "封底", imageUrl },
    ],
    characters: [],
  });
  return { owner, other, book };
}

async function sessionCookie(username: string, password: string) {
  const { SESSION_COOKIE, signIn } = await import("@/lib/auth/session");
  const session = await signIn(username, password);
  return `${SESSION_COOKIE}=${session!.token}`;
}

function request(url: string, cookie?: string) {
  return new NextRequest(url, { method: "POST", headers: cookie ? { cookie } : {} });
}

describe("owner-scoped R2 export API", () => {
  it("lets a book owner publish and rejects unauthenticated, other-user and admin requests", async () => {
    const { book } = await seedBook();
    const { setAdminCookie } = await import("@/lib/admin/admin-session");
    const adminResponse = setAdminCookie(NextResponse.json({}), new Request("http://127.0.0.1/"));
    const adminCookie = `sb_admin=${adminResponse.cookies.get("sb_admin")!.value}`;
    const { POST } = await import("@/app/api/books/[id]/r2-export/route");
    const url = `http://127.0.0.1/api/books/${book.id}/r2-export`;
    const context = { params: Promise.resolve({ id: book.id }) };

    expect((await POST(request(url), context)).status).toBe(401);
    expect((await POST(request(url, await sessionCookie("other", "other-pass-123")), context)).status).toBe(404);
    expect((await POST(request(url, adminCookie), context)).status).toBe(401);

    const ownerResponse = await POST(
      request(url, await sessionCookie("owner", "owner-pass-123")),
      context,
    );
    expect(ownerResponse.status).toBe(200);
    const body = await ownerResponse.json();
    expect(body.bookId).toBe(book.id);
    // The folder is readable (title + id short code) instead of a bare uuid.
    expect(body.keys).toHaveLength(3);
    expect(body.keys[0]).toMatch(/^picture-book\/books\/pictures\/小船-[0-9a-z]{8}\/cover\.webp$/);
    expect(body.keys[1]).toBe(body.keys[0].replace("cover.webp", "page-01.webp"));
    expect(body.keys[2]).toBe(body.keys[0].replace("cover.webp", "book.json"));
  });

  it("returns a not-configured error to the owner when R2 is not configured", async () => {
    const { book } = await seedBook();
    for (const key of ["R2_ENDPOINT", "R2_BUCKET", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY"]) {
      vi.stubEnv(key, "");
    }
    const { POST } = await import("@/app/api/books/[id]/r2-export/route");
    const response = await POST(
      request(`http://127.0.0.1/api/books/${book.id}/r2-export`, await sessionCookie("owner", "owner-pass-123")),
      { params: Promise.resolve({ id: book.id }) },
    );
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({ error: expect.stringContaining("R2 未配置") });
  });
});
