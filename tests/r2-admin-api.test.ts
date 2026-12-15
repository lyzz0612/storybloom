import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

vi.mock("@/lib/storage/r2-upload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/storage/r2-upload")>();
  return {
    ...actual,
    createR2Sender: () => async () => undefined,
  };
});

let root: string;

beforeEach(async () => {
  vi.resetModules();
  root = await mkdtemp(path.join(os.tmpdir(), "storybloom-r2-admin-"));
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
  const user = await createUser({ username: "mama", password: "reader-pass-123" });
  const png = await sharp({ create: { width: 3, height: 3, channels: 3, background: "red" } }).png().toBuffer();
  const imageUrl = `data:image/png;base64,${png.toString("base64")}`;
  const book = await publishBook(user.id, {
    title: "小船",
    style: "watercolor",
    pages: [
      { kind: "cover", page: 0, text: "封面", imageUrl },
      { kind: "inner", page: 1, text: "出发了", imageUrl },
      { kind: "back", page: 2, text: "封底", imageUrl },
    ],
    characters: [],
  });
  return { user, book };
}

async function adminCookie() {
  const { setAdminCookie } = await import("@/lib/admin/admin-session");
  const response = setAdminCookie(NextResponse.json({}), new Request("http://127.0.0.1/"));
  return response.cookies.get("sb_admin")!.value;
}

function cookieRequest(url: string, cookie?: string) {
  return new Request(url, { headers: cookie ? { cookie } : {} });
}

describe("admin R2 API", () => {
  it("lists published books for an admin and rejects missing or user sessions", async () => {
    const { book } = await seedBook();
    const { signIn } = await import("@/lib/auth/session");
    const userSession = await signIn("mama", "reader-pass-123");
    const { GET } = await import("@/app/api/admin/r2/books/route");
    const url = "http://127.0.0.1/api/admin/r2/books";

    expect((await GET(cookieRequest(url))).status).toBe(401);
    expect((await GET(cookieRequest(url, `sb_session=${userSession!.token}`))).status).toBe(401);
    const response = await GET(cookieRequest(url, `sb_admin=${await adminCookie()}`));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      configReady: true,
      configError: null,
      books: [
        {
          id: book.id,
          title: "小船",
          ownerUsername: "mama",
          pageCount: 1,
        },
      ],
    });
  });

  it("publishes only for an admin session and keeps an admin session out of user auth", async () => {
    const { book } = await seedBook();
    const { signIn, getAuthenticatedUser } = await import("@/lib/auth/session");
    const userSession = await signIn("mama", "reader-pass-123");
    const { POST } = await import("@/app/api/admin/r2/books/[id]/export/route");
    const url = `http://127.0.0.1/api/admin/r2/books/${book.id}/export`;
    const context = { params: Promise.resolve({ id: book.id }) };

    expect((await POST(cookieRequest(url), context)).status).toBe(401);
    expect((await POST(cookieRequest(url, `sb_session=${userSession!.token}`), context)).status).toBe(401);
    expect(await getAuthenticatedUser(cookieRequest(url, `sb_admin=${await adminCookie()}`))).toBeNull();

    const response = await POST(cookieRequest(url, `sb_admin=${await adminCookie()}`), context);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      bookId: book.id,
      keys: [
        `picture-book/books/${book.id}/cover.webp`,
        `picture-book/books/${book.id}/images.zip`,
        `picture-book/books/${book.id}/book.json`,
      ],
    });
  });

  it("reports a not-configured R2 and rejects publication with an explicit error", async () => {
    const { book } = await seedBook();
    for (const key of ["R2_ENDPOINT", "R2_BUCKET", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY"]) {
      vi.stubEnv(key, "");
    }
    const { GET } = await import("@/app/api/admin/r2/books/route");
    const { POST } = await import("@/app/api/admin/r2/books/[id]/export/route");
    const cookie = `sb_admin=${await adminCookie()}`;
    const list = await GET(cookieRequest("http://127.0.0.1/api/admin/r2/books", cookie));
    expect(list.status).toBe(200);
    await expect(list.json()).resolves.toMatchObject({ configReady: false, configError: expect.stringContaining("R2 未配置") });

    const response = await POST(
      cookieRequest(`http://127.0.0.1/api/admin/r2/books/${book.id}/export`, cookie),
      { params: Promise.resolve({ id: book.id }) },
    );
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({ error: expect.stringContaining("R2 未配置") });
  });
});
