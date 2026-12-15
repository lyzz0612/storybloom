import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDatabase } from "@/lib/db/sqlite";
import { createUser } from "@/lib/auth/users";
import { SESSION_COOKIE, signIn } from "@/lib/auth/session";
import { publishBook } from "@/lib/books/book-store";
import { buildBookArchive, buildR2BookPackage } from "@/lib/books/book-export";
import { GET } from "@/app/api/books/[id]/export/route";
import { readZip } from "./zip-reader";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "storybloom-export-"));
  vi.stubEnv("STORYBLOOM_DATA_DIR", root);
  vi.stubEnv("STORYBLOOM_DB_PATH", path.join(root, "db", "test.sqlite"));
  vi.stubEnv("STORYBLOOM_MEDIA_DIR", path.join(root, "media"));
});

afterEach(async () => {
  closeDatabase();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

async function imageDataUri() {
  const png = await sharp({
    create: { width: 3, height: 3, channels: 3, background: "red" },
  }).png().toBuffer();
  return `data:image/png;base64,${png.toString("base64")}`;
}

async function createBook(options: { missingInner?: boolean; missingCover?: boolean } = {}, userId = "owner-a") {
  const image = await imageDataUri();
  return publishBook(userId, {
    title: "小船",
    style: "watercolor",
    summary: "去远航",
    pages: [
      { kind: "cover", page: 0, text: "封面", ...(options.missingCover ? {} : { imageUrl: image }) },
      { kind: "inner", page: 1, text: "出发了", imageUrl: image },
      { kind: "inner", page: 2, text: "到岸了", ...(options.missingInner ? {} : { imageUrl: image }) },
      { kind: "back", page: 3, text: "封底", imageUrl: image },
    ],
    characters: [{ name: "小满", role: "child" }],
  });
}

describe("book export packages", () => {
  it("writes a full ZIP with book.json, characters.json and all images but no story.txt", async () => {
    const book = await createBook();
    const result = await buildBookArchive("owner-a", book.id);
    const entries = readZip(result.archive);
    const names = entries.map((entry) => entry.name).sort();

    expect(names).toEqual([
      "back.webp",
      "book.json",
      "characters.json",
      "cover.webp",
      "page-01.webp",
      "page-02.webp",
    ]);
    expect(names).not.toContain("story.txt");

    const manifest = JSON.parse(entries.find((entry) => entry.name === "book.json")!.data.toString("utf8"));
    expect(manifest).toMatchObject({ id: book.id, title: "小船", summary: "去远航", cover: "cover.webp" });
    expect(manifest.pages.map((page: { kind: string; page: number }) => [page.kind, page.page])).toEqual([
      ["cover", 0],
      ["inner", 1],
      ["inner", 2],
      ["back", 3],
    ]);
    expect(manifest.pages.every((page: { image: string | null }) => page.image !== null)).toBe(true);
    expect(JSON.parse(entries.find((entry) => entry.name === "characters.json")!.data.toString("utf8"))).toEqual([
      { name: "小满", role: "child" },
    ]);
  });

  it("packs only inner pages and images for the R2 reader package", async () => {
    const book = await createBook();
    const pkg = await buildR2BookPackage("owner-a", book.id);
    expect(pkg.cover.byteLength).toBeGreaterThan(0);

    const manifest = JSON.parse(pkg.bookJson.toString("utf8"));
    expect(manifest.pages).toEqual([
      { kind: "inner", page: 1, text: "出发了", image: "page-01.webp" },
      { kind: "inner", page: 2, text: "到岸了", image: "page-02.webp" },
    ]);
    expect(manifest.pages.some((page: { kind: string }) => page.kind === "cover" || page.kind === "back")).toBe(false);

    const entries = readZip(pkg.imagesZip);
    expect(entries.map((entry) => entry.name)).toEqual(["page-01.webp", "page-02.webp"]);
    expect(entries.some((entry) => entry.name === "cover.webp" || entry.name === "back.webp" || entry.name.endsWith(".json"))).toBe(false);
  });

  it("writes null for a missing page image and omits that image from both packages", async () => {
    const book = await createBook({ missingInner: true });
    const full = await buildBookArchive("owner-a", book.id);
    const fullManifest = JSON.parse(readZip(full.archive).find((entry) => entry.name === "book.json")!.data.toString("utf8"));
    expect(fullManifest.pages.find((page: { page: number }) => page.page === 2).image).toBeNull();
    expect(readZip(full.archive).some((entry) => entry.name === "page-02.webp")).toBe(false);

    const pkg = await buildR2BookPackage("owner-a", book.id);
    const readerManifest = JSON.parse(pkg.bookJson.toString("utf8"));
    expect(readerManifest.pages.find((page: { page: number }) => page.page === 2).image).toBeNull();
    expect(readZip(pkg.imagesZip).map((entry) => entry.name)).toEqual(["page-01.webp"]);
  });

  it("refuses to create an R2 reader package without a cover", async () => {
    const book = await createBook({ missingCover: true });
    await expect(buildR2BookPackage("owner-a", book.id)).rejects.toMatchObject({
      code: "BOOK_INCOMPLETE",
    });
  });

  it("keeps the manual export route owner-scoped", async () => {
    const owner = await createUser({ username: "export-owner", password: "owner-pass-123" });
    const other = await createUser({ username: "export-other", password: "other-pass-123" });
    const ownerSession = await signIn(owner.username, "owner-pass-123");
    const otherSession = await signIn(other.username, "other-pass-123");
    const book = await createBook({}, owner.id);
    const url = `http://localhost/api/books/${book.id}/export`;
    const context = { params: Promise.resolve({ id: book.id }) };

    const ownerResponse = await GET(
      new NextRequest(url, { headers: { cookie: `${SESSION_COOKIE}=${ownerSession!.token}` } }),
      context,
    );
    expect(ownerResponse.status).toBe(200);
    expect(ownerResponse.headers.get("content-type")).toBe("application/zip");
    const entries = readZip(Buffer.from(await ownerResponse.arrayBuffer()));
    expect(entries.map((entry) => entry.name)).toContain("book.json");
    expect(entries.map((entry) => entry.name)).not.toContain("story.txt");

    const otherResponse = await GET(
      new NextRequest(url, { headers: { cookie: `${SESSION_COOKIE}=${otherSession!.token}` } }),
      context,
    );
    expect(otherResponse.status).toBe(404);
  });
});
