import fs from "node:fs";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { create as openFont } from "fontkit";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import sharp from "sharp";
import subsetFont from "subset-font";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import BookFontFace from "@/components/book/BookFontFace";
import BookFontFaces from "@/components/book/BookFontFaces";
import { buildBookManifest } from "@/lib/books/book-manifest";
import { buildBookPdf } from "@/lib/books/book-pdf";
import { publishDraft } from "@/lib/books/book-publish-store";
import { getBook } from "@/lib/books/book-store";
import type { PublishedBook } from "@/lib/books/book-model";
import { closeDatabase, getDatabase } from "@/lib/db/sqlite";
import { createDraft, updateDraft } from "@/lib/drafts/draft-store";
import { currentRevision } from "@/lib/drafts/draft-model";
import {
  BOOK_BUILTIN_FONTS,
  BOOK_FONT_GLOBAL_WEB_TEXT,
  BOOK_FONT_PREVIEW_TEXT,
  BOOK_FONT_UPLOAD_LIMITS,
  bookFontFaceRule,
  bookFontFacesCss,
  bookFontStack,
  bookFontStackFromOptions,
  bookFontWebFamily,
  detectFontFormat,
} from "@/lib/fonts/font-catalog";
import { BOOK_FONT_STACKS, bookFrameCssVars, resolveBookPageSnapshot } from "@/lib/book-layout";
import { prepareFontconfig } from "@/lib/fonts/font-fontconfig";
import { getBuiltinFontRoot, getFontsRoot } from "@/lib/fonts/font-paths";
import { resolvePdfFontSelection } from "@/lib/fonts/font-pdf";
import { listBookFonts, listBookFontOptions, resolveBookFont, withResolvedFontStack } from "@/lib/fonts/font-registry";
import { FontParseError, parseFontBuffer } from "@/lib/fonts/font-parse";
import { subsetCharacters, subsetFontForWeb } from "@/lib/fonts/font-subset";
import {
  FontUploadError,
  installUploadedFont,
  readUploadedFont,
  readUploadedFonts,
  setUploadedFontEnabled,
} from "@/lib/fonts/font-store";
import { GET as readFontFile } from "@/app/api/fonts/[id]/route";
import { GET as listFonts } from "@/app/api/fonts/route";
import { GET as readAdminFonts, POST as uploadFont } from "@/app/api/admin/fonts/route";

const ZCOOL = BOOK_BUILTIN_FONTS.find((font) => font.id === "zcool-kuaile")!;
const NOTO_SERIF = BOOK_BUILTIN_FONTS.find((font) => font.id === "noto-serif-cjk-sc")!;

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "storybloom-fonts-"));
  vi.stubEnv("STORYBLOOM_DATA_DIR", root);
  vi.stubEnv("STORYBLOOM_DB_PATH", path.join(root, "db", "test.sqlite"));
  vi.stubEnv("STORYBLOOM_MEDIA_DIR", path.join(root, "media"));
  vi.stubEnv("FONTCONFIG_FILE", path.join(root, "fonts", "fonts.conf"));
  prepareFontconfig();
});

afterEach(async () => {
  closeDatabase();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

function builtinBytes(font: (typeof BOOK_BUILTIN_FONTS)[number]) {
  return fs.readFileSync(path.join(getBuiltinFontRoot(), font.file));
}

function streamOf(buffer: Buffer, chunkSize = 64 * 1024): ReadableStream<Uint8Array> {
  let offset = 0;
  return new ReadableStream({
    pull(controller) {
      if (offset >= buffer.byteLength) {
        controller.close();
        return;
      }
      controller.enqueue(new Uint8Array(buffer.subarray(offset, offset + chunkSize)));
      offset += chunkSize;
    },
  });
}

function install(
  buffer: Buffer,
  overrides: Partial<Parameters<typeof installUploadedFont>[0]> = {},
) {
  return installUploadedFont({
    stream: streamOf(buffer),
    fileName: "My Font.ttf",
    usage: "body",
    licenseConfirmed: true,
    actor: "admin",
    ...overrides,
  });
}

describe("font format, size and corruption gates", () => {
  it("detects TTF, OTF and WOFF2 from magic bytes and rejects other containers", async () => {
    expect(detectFontFormat(builtinBytes(ZCOOL).subarray(0, 4))).toBe("ttf");
    expect(detectFontFormat(builtinBytes(NOTO_SERIF).subarray(0, 4))).toBe("otf");

    const woff2 = await subsetFont(builtinBytes(ZCOOL), "小满", { targetFormat: "woff2" });
    expect(detectFontFormat(woff2.subarray(0, 4))).toBe("woff2");
    expect(detectFontFormat(Buffer.from("wOFF"))).toBeNull();
    expect(detectFontFormat(Buffer.from("ttcf"))).toBeNull();
    expect(detectFontFormat(Buffer.from("PK\u0003\u0004"))).toBeNull();
  });

  it("ignores the file extension and stores the detected container", async () => {
    const woff2 = await subsetFont(builtinBytes(ZCOOL), "小满的绘本", { targetFormat: "woff2" });
    const installed = await install(Buffer.from(woff2), { fileName: "actually-a-ttf.ttf" });
    expect(installed.format).toBe("woff2");
    // WOFF2 is unreadable for fontconfig, so an export copy is written as well.
    const directory = path.join(getFontsRoot(), installed.id);
    expect(installed.pdfFileName).toBe("pdf.ttf");
    expect(fs.existsSync(path.join(directory, "pdf.ttf"))).toBe(true);
  });

  it("rejects a file above the class limit instead of buffering it", async () => {
    const header = builtinBytes(ZCOOL).subarray(0, 4);
    const oversize = Buffer.concat([header, Buffer.alloc(BOOK_FONT_UPLOAD_LIMITS.title + 4096)]);
    await expect(install(oversize, { usage: "title" })).rejects.toMatchObject({
      status: 413,
      message: expect.stringContaining("8.0 MB"),
    });
    await expect(readdir(getFontsRoot()).catch(() => [])).resolves.not.toContain(
      expect.stringContaining(".upload-"),
    );
  });

  it("rejects a corrupted font with a readable message", async () => {
    const broken = Buffer.concat([Buffer.from([0, 1, 0, 0]), Buffer.alloc(2048, 7)]);
    expect(() => parseFontBuffer(broken)).toThrow(FontParseError);
    await expect(install(broken)).rejects.toThrow(/损坏|无法解析/);
  });

  it("refuses an upload without the licence confirmation", async () => {
    await expect(install(builtinBytes(ZCOOL), { licenseConfirmed: false })).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining("授权"),
    });
  });
});

describe("atomic installation and failure rollback", () => {
  it("publishes the directory with font.json and LICENSE in one rename", async () => {
    const installed = await install(builtinBytes(ZCOOL), { name: "小店招牌体", licenseText: "OFL-1.1" });
    const directory = path.join(getFontsRoot(), installed.id);

    expect(fs.existsSync(path.join(directory, "font.ttf"))).toBe(true);
    expect(path.basename(directory)).toBe(installed.id);
    const metadata = JSON.parse(fs.readFileSync(path.join(directory, "font.json"), "utf8"));
    expect(metadata).toMatchObject({
      id: installed.id,
      family: "ZCOOL KuaiLe",
      postscriptName: "ZCOOLKuaiLe-Regular",
      source: "upload",
      licenseConfirmedBy: "admin",
      licenseFileName: "LICENSE",
    });
    expect(metadata.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(metadata.glyphCount).toBeGreaterThan(1000);
    expect(metadata.cjkCoverage).toBeGreaterThan(0.9);
    expect(fs.readFileSync(path.join(directory, "LICENSE"), "utf8").trim()).toBe("OFL-1.1");

    const leftovers = (await readdir(getFontsRoot())).filter((name) => name.startsWith("."));
    expect(leftovers).toEqual([]);
  });

  it("keeps installed fonts untouched when the next upload fails", async () => {
    const first = await install(builtinBytes(ZCOOL));
    const before = await readdir(getFontsRoot());

    await expect(install(Buffer.from("not a font at all"))).rejects.toBeInstanceOf(FontUploadError);

    expect(await readdir(getFontsRoot())).toEqual(before);
    expect(readUploadedFont(first.id)?.sha256).toBe(first.sha256);
    expect(listBookFonts({ includeDisabled: true }).some((font) => font.id === first.id)).toBe(true);
  });

  it("cleans the staging folder when the request body breaks mid-stream", async () => {
    let sent = 0;
    const broken = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent === 0) {
          controller.enqueue(new Uint8Array(builtinBytes(ZCOOL).subarray(0, 512)));
          sent += 1;
          return;
        }
        controller.error(new Error("connection reset"));
      },
    });

    await expect(installUploadedFont({
      stream: broken,
      fileName: "broken.ttf",
      usage: "body",
      licenseConfirmed: true,
      actor: "admin",
    })).rejects.toThrow(/connection reset/);
    expect((await readdir(getFontsRoot())).filter((name) => name.startsWith("."))).toEqual([]);
  });
});

describe("unified font registry", () => {
  it("merges the four built-in faces with uploads and hides disabled ones from pickers", async () => {
    const builtin = listBookFonts();
    expect(builtin.map((font) => font.id)).toEqual(BOOK_BUILTIN_FONTS.map((font) => font.id));
    expect(builtin.every((font) => font.source === "builtin" && font.enabled)).toBe(true);

    const uploaded = await install(builtinBytes(ZCOOL), { name: "上传体", usage: "title" });
    const merged = listBookFonts();
    expect(merged).toHaveLength(BOOK_BUILTIN_FONTS.length + 1);
    const entry = merged.find((font) => font.id === uploaded.id)!;
    expect(entry).toMatchObject({ name: "上传体", usage: "title", source: "upload", enabled: true });
    expect(entry.stack).toContain(bookFontWebFamily(uploaded.id));
    expect(entry.fileUrl).toBe(`/api/fonts/${uploaded.id}`);

    setUploadedFontEnabled(uploaded.id, false, "admin");
    expect(listBookFonts().some((font) => font.id === uploaded.id)).toBe(false);
    expect(listBookFonts({ includeDisabled: true }).find((font) => font.id === uploaded.id)?.enabled).toBe(false);
    expect(resolveBookFont(uploaded.id)?.enabled).toBe(false);
  });

  it("ships the built-in faces the admin console lists", () => {
    const fonts = readUploadedFonts();
    expect(fonts).toEqual([]);
    for (const font of listBookFonts()) {
      expect(fs.existsSync(path.join(getBuiltinFontRoot(), BOOK_BUILTIN_FONTS.find((item) => item.id === font.id)!.file))).toBe(true);
      expect(font.glyphCount).toBeGreaterThan(5000);
    }
  });
});

describe("web font route and @font-face injection", () => {
  it("serves a WOFF2 subset small enough for a first paint", async () => {
    const response = await readFontFile(
      new Request(`http://localhost/api/fonts/${ZCOOL.id}?text=${encodeURIComponent("小满蹲在门口，系好了鞋带。")}`),
      { params: Promise.resolve({ id: ZCOOL.id }) },
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("font/woff2");
    const bytes = Buffer.from(await response.arrayBuffer());
    expect(detectFontFormat(bytes.subarray(0, 4))).toBe("woff2");
    expect(bytes.byteLength).toBeLessThan(200 * 1024);
    expect(bytes.byteLength).toBeLessThan(ZCOOL.sizeBytes / 10);
  });

  it("answers 404 for unknown and disabled fonts so the CSS stack falls back", async () => {
    const missing = await readFontFile(
      new Request("http://localhost/api/fonts/font_missing"),
      { params: Promise.resolve({ id: "font_missing" }) },
    );
    expect(missing.status).toBe(404);

    const uploaded = await install(builtinBytes(ZCOOL));
    setUploadedFontEnabled(uploaded.id, false, "admin");
    const disabled = await readFontFile(
      new Request(`http://localhost/api/fonts/${uploaded.id}`),
      { params: Promise.resolve({ id: uploaded.id }) },
    );
    expect(disabled.status).toBe(404);
  });

  it("injects one @font-face rule pointing at the subsetting route", () => {
    const markup = renderToStaticMarkup(
      createElement(BookFontFace, { fontId: ZCOOL.id, text: "小满蹲在门口" }),
    );
    expect(markup).toContain("@font-face");
    expect(markup).toContain(bookFontWebFamily(ZCOOL.id));
    expect(markup).toContain(`/api/fonts/${ZCOOL.id}?text=`);
    expect(markup).toContain(encodeURIComponent("小满蹲在门口"));
    expect(renderToStaticMarkup(createElement(BookFontFace, { text: "没有字体" }))).toBe("");
  });
});

describe("PDF export font fallback", () => {
  it("uses the registry family only when fontconfig can see it in this process", async () => {
    expect(resolvePdfFontSelection({ ...tokens(), font: "serif" })).toMatchObject({
      family: expect.stringContaining("KaiTi"),
      fellBack: false,
    });
    expect(resolvePdfFontSelection({ ...tokens(), fontId: "font_missing" })).toMatchObject({
      fellBack: true,
      family: expect.stringContaining("KaiTi"),
      warning: expect.stringContaining("不存在"),
    });
    expect(resolvePdfFontSelection({ ...tokens(), fontId: ZCOOL.id })).toMatchObject({
      family: "ZCOOL KuaiLe",
      fellBack: false,
    });

    const uploaded = await install(builtinBytes(ZCOOL));
    const fresh = resolvePdfFontSelection({ ...tokens(), fontId: uploaded.id });
    expect(fresh.fellBack).toBe(true);
    expect(fresh.warning).toContain("重启容器");
  });

  it("exports a PDF with a warning instead of failing when the font disappeared", async () => {
    const draft = createDraft("alice", { title: "小船", innerTexts: ["出发了"] })!;
    const png = await sharp({ create: { width: 6, height: 6, channels: 3, background: "blue" } }).png().toBuffer();
    const pages = currentRevision(draft).pages.map((page) => ({
      ...page,
      imageStatus: "complete" as const,
      imageUrl: `data:image/png;base64,${png.toString("base64")}`,
    }));
    updateDraft("alice", draft.id, { pages });
    const book = await publishDraft("alice", draft.id);
    getDatabase()
      .prepare("UPDATE books SET layout_style = ? WHERE id = ?")
      .run(JSON.stringify({ ...getBook("alice", book.id)!.layoutStyle, fontId: "font_gone" }), book.id);

    const result = await buildBookPdf("alice", book.id);
    expect(result.pdf.subarray(0, 4).toString()).toBe("%PDF");
    expect(result.fontWarnings.join(" ")).toContain("font_gone");
  });
});

describe("book.json cross-repository contract", () => {
  it("keeps the serif/sans literal and adds fontId plus the resolved stack", () => {
    const layout = tokens();
    const book: PublishedBook = {
      id: "b", title: "小船", style: "watercolor", theme: "default",
      layoutStyle: {
        ...layout,
        label: { text: "StoryBloom", note: "家庭自制绘本" },
        cover: {
          ...layout,
          fontId: ZCOOL.id,
          fontStack: `"${bookFontWebFamily(ZCOOL.id)}", "ZCOOL KuaiLe", serif`,
          label: { text: "StoryBloom", note: "家庭自制绘本" },
        },
      },
      summary: "", isbn: "", pageCount: 1,
      pages: [{ kind: "cover", page: 0, text: "小船" }],
      characters: [], createdAt: "t", updatedAt: "t",
    } as PublishedBook;

    const manifest = buildBookManifest(book, new Set(), "reader");
    expect(manifest.coverStyle.font).toBe("serif");
    expect(manifest.coverStyle.fontId).toBe(ZCOOL.id);
    expect(manifest.coverStyle.fontStack).toContain(bookFontWebFamily(ZCOOL.id));
    expect(manifest.backStyle.font).toBe("serif");
    expect(manifest.backStyle.fontId).toBeUndefined();
  });
});

describe("admin-only upload endpoint", () => {
  it("rejects a request without the admin cookie", async () => {
    vi.stubEnv("ADMIN_PASSWORD", "admin-pass-123");
    vi.stubEnv("ADMIN_COOKIE_SECRET", "0123456789abcdef0123");
    const response = await uploadFont(new Request(
      "http://localhost/api/admin/fonts?usage=body&licenseConfirmed=1",
      { method: "POST", body: new Uint8Array(builtinBytes(ZCOOL)) },
    ));
    expect(response.status).toBe(401);
    expect(readUploadedFonts()).toEqual([]);

    const list = await readAdminFonts(new Request("http://localhost/api/admin/fonts"));
    expect(list.status).toBe(401);
  });
});

describe("preview rendering per font", () => {
  it("gives each preview row its own family instead of one shared face", async () => {
    const first = await install(builtinBytes(ZCOOL), { name: "字体一" });
    const second = await install(builtinBytes(NOTO_SERIF), { name: "字体二" });
    const rows = listBookFontOptions().filter((font) => font.id === first.id || font.id === second.id);

    expect(rows).toHaveLength(2);
    expect(rows[0].stack).not.toBe(rows[1].stack);
    for (const font of rows) {
      // The injected family always leads the stack, so a row can never borrow
      // the neighbouring font's face.
      expect(font.stack.startsWith(`"${bookFontWebFamily(font.id)}"`)).toBe(true);
      expect(bookFontWebFamily(font.id)).toBe(`SBFont_${font.id}`);
    }
    const css = bookFontFacesCss(rows, BOOK_FONT_GLOBAL_WEB_TEXT);
    const families = [...css.matchAll(/font-family:"([^"]+)"/g)].map((match) => match[1]);
    expect(new Set(families).size).toBe(2);
    expect(css).toContain(`/api/fonts/${first.id}?text=`);
    expect(css).toContain(`/api/fonts/${second.id}?text=`);
  });

  it("keeps the panel sample copy inside every subset", () => {
    const characters = subsetCharacters("小满回家");
    for (const character of BOOK_FONT_PREVIEW_TEXT) expect(characters).toContain(character);
  });

  it("serves different bytes per font for the same text", async () => {
    const text = BOOK_FONT_PREVIEW_TEXT;
    const a = await subsetFontForWeb({
      id: "font_aaa", version: "v1", source: builtinBytes(ZCOOL), format: "ttf", text,
    });
    const b = await subsetFontForWeb({
      id: "font_bbb", version: "v1", source: builtinBytes(NOTO_SERIF), format: "otf", text,
    });
    // A cache keyed only by `text` would hand back the first font's bytes here.
    expect(a.data.equals(b.data)).toBe(false);

    const again = await subsetFontForWeb({
      id: "font_aaa", version: "v1", source: builtinBytes(ZCOOL), format: "ttf", text,
    });
    expect(again.data).toBe(a.data);
  });

  it("keeps the sample glyphs in the served subset even for narrow book text", async () => {
    const uploaded = await install(builtinBytes(ZCOOL), { name: "窄子集字体" });
    const response = await readFontFile(
      new Request(`http://localhost/api/fonts/${uploaded.id}?text=${encodeURIComponent("小满")}`),
      { params: Promise.resolve({ id: uploaded.id }) },
    );
    expect(response.status).toBe(200);
    const font = openFont(Buffer.from(await deferWoff2(Buffer.from(await response.arrayBuffer()))));
    expect(font.hasGlyphForCodePoint("小".codePointAt(0)!)).toBe(true);
    for (const character of "门口，系好了鞋带。") {
      expect(font.hasGlyphForCodePoint(character.codePointAt(0)!)).toBe(true);
    }
  });
});

async function deferWoff2(data: Buffer) {
  const { decompress } = await import("wawoff2");
  return Buffer.from(await decompress(data));
}

describe("global @font-face injection", () => {
  it("covers every available font and skips disabled or missing ones", async () => {
    const uploaded = await install(builtinBytes(ZCOOL), { name: "会被停用的字体" });
    const available = listBookFontOptions();
    const css = bookFontFacesCss(available, BOOK_FONT_GLOBAL_WEB_TEXT);

    expect(css.match(/@font-face/g)).toHaveLength(available.length);
    for (const font of available) expect(css).toContain(bookFontWebFamily(font.id));

    setUploadedFontEnabled(uploaded.id, false, "admin");
    const after = bookFontFacesCss(listBookFontOptions(), BOOK_FONT_GLOBAL_WEB_TEXT);
    expect(after).not.toContain(bookFontWebFamily(uploaded.id));
    // Nothing available means no rule at all: every stack keeps its fallbacks.
    expect(bookFontFacesCss([], "小满")).toBe("");
  });

  it("renders the global rules server-side so the first paint already has them", () => {
    const fonts = listBookFontOptions();
    const markup = renderToStaticMarkup(createElement(BookFontFaces, { initialFonts: fonts }));
    expect(markup).toContain("data-storybloom-fonts");
    expect(markup.match(/@font-face/g)).toHaveLength(fonts.length);
    for (const font of fonts) expect(markup).toContain(bookFontWebFamily(font.id));
    expect(markup).toContain(`/api/fonts/${ZCOOL.id}?text=`);
    expect(renderToStaticMarkup(createElement(BookFontFaces, { initialFonts: [] }))).toBe("");
  });

  it("includes the preview copy the admin and draft panels render", () => {
    expect(BOOK_FONT_GLOBAL_WEB_TEXT).toContain(BOOK_FONT_PREVIEW_TEXT);
    const rule = bookFontFaceRule(ZCOOL.id, BOOK_FONT_GLOBAL_WEB_TEXT);
    const url = decodeURIComponent(rule);
    for (const character of BOOK_FONT_PREVIEW_TEXT) expect(url).toContain(character);
    // The whole rule travels in one request line: keep it proxy friendly.
    expect(rule.length).toBeLessThan(8000);
  });

  it("re-requests the subset when the preview text changes", () => {
    const first = bookFontFaceRule(ZCOOL.id, "小满");
    const second = bookFontFaceRule(ZCOOL.id, "小满和爸爸");
    expect(second).not.toBe(first);
    expect(decodeURIComponent(second)).toContain("爸");
    // Duplicated characters are collapsed, so the URL stays short.
    expect(bookFontFaceRule(ZCOOL.id, "小小小小满")).toContain(encodeURIComponent("小满"));
  });

  it("lists only enabled fonts for the root layout", async () => {
    const uploaded = await install(builtinBytes(ZCOOL));
    const body = await (await listFonts()).json();
    expect(body.fonts).toHaveLength(BOOK_BUILTIN_FONTS.length + 1);
    expect(body.fonts.map((font: { id: string }) => font.id)).toContain(uploaded.id);

    setUploadedFontEnabled(uploaded.id, false, "admin");
    const after = await (await listFonts()).json();
    expect(after.fonts.map((font: { id: string }) => font.id)).not.toContain(uploaded.id);
  });
});

describe("style panel switching", () => {
  it("switches the preview stack the moment another font is picked", () => {
    const base = {
      ...tokens(),
      label: { text: "StoryBloom", note: "家庭自制绘本" },
      fontId: ZCOOL.id,
      fontStack: bookFontStack(ZCOOL.id, ZCOOL.family, "sans"),
    };
    expect(bookFrameCssVars(base)["--page-font"]).toContain("ZCOOL KuaiLe");

    const picked = resolveBookPageSnapshot(base, { fontId: "noto-serif-cjk-sc" });
    expect(picked.fontId).toBe("noto-serif-cjk-sc");
    // The stale stack is dropped so the picker (client) or server resolves it.
    expect(picked.fontStack).toBeUndefined();

    const resolved = {
      ...picked,
      fontStack: bookFontStackFromOptions(picked.fontId, listBookFontOptions(), BOOK_FONT_STACKS[picked.font]),
    };
    expect(bookFrameCssVars(resolved)["--page-font"]).toContain("Noto Serif CJK SC");
  });

  it("falls back to the legacy stack when the picked font disappeared", () => {
    const stale = { ...tokens(), fontId: "font_gone" };
    expect(bookFrameCssVars(stale)["--page-font"]).toBe(BOOK_FONT_STACKS.serif);
    expect(withResolvedFontStack(stale).fontStack).toBe(BOOK_FONT_STACKS.serif);
    expect(bookFontStackFromOptions("font_gone", listBookFontOptions(), BOOK_FONT_STACKS.sans))
      .toBe(BOOK_FONT_STACKS.sans);
  });
});

function tokens() {
  return {
    paper: "#ffffff",
    ink: "#3b322c",
    accent: "#b79b7f",
    font: "serif" as const,
    sizes: { body: 14, coverTitle: 34, coverSummary: 11, backText: 15, brand: 10 },
  };
}