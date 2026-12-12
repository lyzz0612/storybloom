import "server-only";

import { PDFDocument } from "pdf-lib";
import sharp from "sharp";
import {
  buildBookArchiveFileName,
  bookAssetName,
  type PublishedBook,
  type PublishedBookPage,
} from "@/lib/books/book-model";
import { getBook } from "@/lib/books/book-store";
import { readMediaObject } from "@/lib/media/media-store";

/**
 * Builds a shareable picture-book PDF from a published book. Illustration and
 * text are composed into one image per page with sharp, so Chinese text is
 * rendered by the host font stack (Noto CJK here) rather than embedded as a
 * font file. The PDF itself is then just full-page JPEGs.
 */

const BOOK_BUCKET = "books";
const PAGE_WIDTH = 1600;
const PAGE_HEIGHT = 1200;
const IMAGE_HEIGHT = 850;
const PANEL_TOP = IMAGE_HEIGHT;
const TEXT_LEFT = 96;
const TEXT_MAX_WIDTH = PAGE_WIDTH - TEXT_LEFT * 2;
const FONT_STACK =
  "Noto Serif CJK SC, Noto Sans CJK SC, Source Han Serif SC, Songti SC, serif";

export class BookPdfError extends Error {
  constructor(
    readonly code: "BOOK_NOT_FOUND",
    message: string,
  ) {
    super(message);
    this.name = "BookPdfError";
  }
}

export interface FittedText {
  size: number;
  lineHeight: number;
  lines: string[];
  truncated: boolean;
}

function charWidth(ch: string) {
  if (/[\u3000-\u303f\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(ch)) {
    return 1;
  }
  if (/\s/.test(ch)) return 0.35;
  return 0.56;
}

function isAsciiWordChar(ch: string) {
  return /[A-Za-z0-9'’\-]/.test(ch);
}

/**
 * Wraps by estimated glyph width. CJK characters can break anywhere; latin
 * words stay together unless a single word is wider than the line.
 */
export function wrapBookText(text: string, fontSize: number, maxWidth: number) {
  const lines: string[] = [];
  const spaceWidth = charWidth(" ") * fontSize;

  for (const paragraph of text.replace(/\r/g, "").split(/\n+/)) {
    const trimmed = paragraph.trim();
    if (!trimmed) continue;
    const chars = Array.from(trimmed);
    let line = "";
    let width = 0;

    const flush = () => {
      if (line.trim()) lines.push(line.trimEnd());
      line = "";
      width = 0;
    };

    for (let index = 0; index < chars.length; ) {
      const ch = chars[index];

      if (ch === " ") {
        if (line && width + spaceWidth <= maxWidth) {
          line += " ";
          width += spaceWidth;
        }
        index += 1;
        continue;
      }

      if (isAsciiWordChar(ch)) {
        let end = index;
        let word = "";
        while (end < chars.length && isAsciiWordChar(chars[end])) {
          word += chars[end];
          end += 1;
        }
        const wordWidth = Array.from(word).reduce(
          (total, letter) => total + charWidth(letter) * fontSize,
          0,
        );

        if (wordWidth > maxWidth) {
          for (const letter of Array.from(word)) {
            const letterWidth = charWidth(letter) * fontSize;
            if (line && width + letterWidth > maxWidth) flush();
            line += letter;
            width += letterWidth;
          }
        } else {
          const separator = line ? spaceWidth : 0;
          if (line && width + separator + wordWidth > maxWidth) flush();
          line += `${line ? " " : ""}${word}`;
          width += separator + wordWidth;
        }
        index = end;
        continue;
      }

      const chWidth = charWidth(ch) * fontSize;
      if (line && width + chWidth > maxWidth) flush();
      line += ch;
      width += chWidth;
      index += 1;
    }
    flush();
  }
  return lines;
}

function truncateLine(line: string, fontSize: number, maxWidth: number) {
  const chars = Array.from(line);
  while (chars.length > 1) {
    const candidate = `${chars.join("").trimEnd()}…`;
    const width = Array.from(candidate).reduce(
      (total, ch) => total + charWidth(ch) * fontSize,
      0,
    );
    if (width <= maxWidth) return candidate;
    chars.pop();
  }
  return line;
}

export function fitBookText(
  text: string,
  options: {
    maxWidth?: number;
    maxLines?: number;
    maxSize?: number;
    minSize?: number;
  } = {},
): FittedText {
  const maxWidth = options.maxWidth ?? TEXT_MAX_WIDTH;
  const maxLines = options.maxLines ?? 3;
  const maxSize = options.maxSize ?? 42;
  const minSize = options.minSize ?? 26;

  for (let size = maxSize; size >= minSize; size -= 2) {
    const lines = wrapBookText(text, size, maxWidth);
    if (lines.length <= maxLines) {
      return {
        size,
        lineHeight: Math.round(size * 1.55),
        lines,
        truncated: false,
      };
    }
  }

  const size = minSize;
  const lines = wrapBookText(text, size, maxWidth);
  const kept = lines.slice(0, maxLines);
  if (kept.length) {
    kept[kept.length - 1] = truncateLine(
      kept[kept.length - 1],
      size,
      maxWidth,
    );
  }
  return {
    size,
    lineHeight: Math.round(size * 1.55),
    lines: kept,
    truncated: lines.length > maxLines,
  };
}

function escapeXml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function textSvg(
  fitted: FittedText,
  input: {
    x: number;
    y: number;
    fill: string;
    anchor?: "start" | "middle" | "end";
    weight?: number;
    letterSpacing?: number;
  },
) {
  const tspans = fitted.lines
    .map(
      (line, index) =>
        `<tspan x="${input.x}" y="${input.y + index * fitted.lineHeight}">${escapeXml(line)}</tspan>`,
    )
    .join("");
  return `<text font-family="${FONT_STACK}" font-size="${fitted.size}" font-weight="${input.weight ?? 400}" fill="${input.fill}" text-anchor="${input.anchor ?? "start"}"${input.letterSpacing ? ` letter-spacing="${input.letterSpacing}"` : ""} xml:space="preserve">${tspans}</text>`;
}

function svg(width: number, height: number, body: string) {
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${body}</svg>`,
  );
}

function softBackground() {
  return svg(
    PAGE_WIDTH,
    IMAGE_HEIGHT,
    `<defs><linearGradient id="warm" x1="0" y1="0" x2="1" y2="1">
       <stop offset="0%" stop-color="#f6dcc7"/>
       <stop offset="55%" stop-color="#eec9a9"/>
       <stop offset="100%" stop-color="#e7b895"/>
     </linearGradient></defs>
     <rect width="${PAGE_WIDTH}" height="${IMAGE_HEIGHT}" fill="url(#warm)"/>
     <circle cx="1320" cy="180" r="150" fill="#fff7ec" opacity="0.35"/>
     <circle cx="260" cy="720" r="210" fill="#fbe9d6" opacity="0.4"/>`,
  );
}

function coverBackground() {
  return svg(
    PAGE_WIDTH,
    PAGE_HEIGHT,
    `<defs><linearGradient id="cover" x1="0" y1="0" x2="1" y2="1">
       <stop offset="0%" stop-color="#f7ddc6"/>
       <stop offset="50%" stop-color="#eabf9b"/>
       <stop offset="100%" stop-color="#d99d78"/>
     </linearGradient></defs>
     <rect width="${PAGE_WIDTH}" height="${PAGE_HEIGHT}" fill="url(#cover)"/>
     <circle cx="1360" cy="220" r="190" fill="#fff7ec" opacity="0.32"/>
     <circle cx="220" cy="980" r="240" fill="#fbe9d6" opacity="0.35"/>`,
  );
}

async function prepareImage(data: Buffer, width: number, height: number) {
  return sharp(data)
    .rotate()
    .resize({ width, height, fit: "cover", position: "attention" })
    .jpeg({ quality: 88, chromaSubsampling: "4:4:4" })
    .toBuffer();
}

async function composeCover(book: PublishedBook, image: Buffer | null) {
  const layers: sharp.OverlayOptions[] = [];
  if (image) {
    layers.push({
      input: await prepareImage(image, PAGE_WIDTH, PAGE_HEIGHT),
      top: 0,
      left: 0,
    });
  } else {
    layers.push({ input: coverBackground(), top: 0, left: 0 });
  }

  const title = fitBookText(book.title, {
    maxWidth: PAGE_WIDTH - 160,
    maxLines: 2,
    maxSize: 78,
    minSize: 46,
  });
  const overlayBody = `
    <defs><linearGradient id="fade" x1="0" y1="0" x2="0" y2="1">
      <stop offset="40%" stop-color="#20140d" stop-opacity="0"/>
      <stop offset="100%" stop-color="#20140d" stop-opacity="0.82"/>
    </linearGradient></defs>
    <rect width="${PAGE_WIDTH}" height="${PAGE_HEIGHT}" fill="url(#fade)"/>
    <text x="80" y="${PAGE_HEIGHT - 260}" font-family="${FONT_STACK}" font-size="28" letter-spacing="6" fill="#f4d9c1">STORYBLOOM · 家庭绘本</text>
    ${textSvg(title, {
      x: 80,
      y: PAGE_HEIGHT - 150,
      fill: "#fffaf3",
      weight: 600,
    })}`;
  layers.push({ input: svg(PAGE_WIDTH, PAGE_HEIGHT, overlayBody), top: 0, left: 0 });

  return sharp({
    create: {
      width: PAGE_WIDTH,
      height: PAGE_HEIGHT,
      channels: 3,
      background: "#f6dcc7",
    },
  })
    .composite(layers)
    .jpeg({ quality: 88, chromaSubsampling: "4:4:4" })
    .toBuffer();
}

async function composeInnerPage(
  page: PublishedBookPage,
  image: Buffer | null,
  pageCount: number,
) {
  const layers: sharp.OverlayOptions[] = [];
  if (image) {
    layers.push({
      input: await prepareImage(image, PAGE_WIDTH, IMAGE_HEIGHT),
      top: 0,
      left: 0,
    });
  } else {
    layers.push({ input: softBackground(), top: 0, left: 0 });
  }

  const fitted = fitBookText(page.text, {
    maxWidth: TEXT_MAX_WIDTH,
    maxLines: 3,
    maxSize: 42,
    minSize: 26,
  });
  const overlayBody = `
    <rect x="0" y="${PANEL_TOP}" width="${PAGE_WIDTH}" height="${PAGE_HEIGHT - PANEL_TOP}" fill="#fbf7f0"/>
    <rect x="0" y="${PANEL_TOP}" width="${PAGE_WIDTH}" height="4" fill="#e7cdb4"/>
    ${textSvg(fitted, {
      x: TEXT_LEFT,
      y: PANEL_TOP + 96,
      fill: "#3c2f26",
    })}
    <text x="${PAGE_WIDTH - 96}" y="${PAGE_HEIGHT - 44}" font-family="${FONT_STACK}" font-size="26" text-anchor="end" fill="#b79b7f">第 ${page.page} 页 / 共 ${pageCount} 页</text>`;
  layers.push({ input: svg(PAGE_WIDTH, PAGE_HEIGHT, overlayBody), top: 0, left: 0 });

  return sharp({
    create: {
      width: PAGE_WIDTH,
      height: PAGE_HEIGHT,
      channels: 3,
      background: "#fbf7f0",
    },
  })
    .composite(layers)
    .jpeg({ quality: 88, chromaSubsampling: "4:4:4" })
    .toBuffer();
}

async function composeBackPage(page: PublishedBookPage, image: Buffer | null) {
  const layers: sharp.OverlayOptions[] = [];
  if (image) {
    layers.push({
      input: await prepareImage(image, PAGE_WIDTH, IMAGE_HEIGHT),
      top: 0,
      left: 0,
    });
  } else {
    layers.push({ input: softBackground(), top: 0, left: 0 });
  }

  const fitted = fitBookText(page.text || "— 完 —", {
    maxWidth: PAGE_WIDTH - 240,
    maxLines: 2,
    maxSize: 38,
    minSize: 26,
  });
  const overlayBody = `
    <rect x="0" y="${PANEL_TOP}" width="${PAGE_WIDTH}" height="${PAGE_HEIGHT - PANEL_TOP}" fill="#fbf7f0"/>
    <rect x="0" y="${PANEL_TOP}" width="${PAGE_WIDTH}" height="4" fill="#e7cdb4"/>
    ${textSvg(fitted, {
      x: PAGE_WIDTH / 2,
      y: PANEL_TOP + 130,
      fill: "#6f5a48",
      anchor: "middle",
    })}`;
  layers.push({ input: svg(PAGE_WIDTH, PAGE_HEIGHT, overlayBody), top: 0, left: 0 });

  return sharp({
    create: {
      width: PAGE_WIDTH,
      height: PAGE_HEIGHT,
      channels: 3,
      background: "#fbf7f0",
    },
  })
    .composite(layers)
    .jpeg({ quality: 88, chromaSubsampling: "4:4:4" })
    .toBuffer();
}

async function readPageImage(
  userId: string,
  bookId: string,
  page: PublishedBookPage,
) {
  if (!page.imageUrl) return null;
  const object = await readMediaObject(
    BOOK_BUCKET,
    `${userId}/${bookId}/${bookAssetName(page)}`,
  );
  return object?.data ?? null;
}

export async function buildBookPdf(userId: string, bookId: string) {
  const book = getBook(userId, bookId);
  if (!book) {
    throw new BookPdfError("BOOK_NOT_FOUND", "没有找到这本绘本。");
  }

  const ordered = [...book.pages].sort((a, b) => a.page - b.page);
  const cover = ordered.find((page) => page.kind === "cover");
  const back = ordered.find((page) => page.kind === "back");
  const inner = ordered.filter((page) => page.kind === "inner");

  const pdf = await PDFDocument.create();
  pdf.setTitle(book.title);
  pdf.setAuthor("StoryBloom");
  pdf.setCreator("StoryBloom 家庭绘本");
  pdf.setProducer("StoryBloom");
  const created = new Date(book.createdAt);
  if (!Number.isNaN(created.getTime())) pdf.setCreationDate(created);

  const pageImages: Buffer[] = [];
  pageImages.push(
    await composeCover(book, cover ? await readPageImage(userId, bookId, cover) : null),
  );
  for (const page of inner) {
    pageImages.push(
      await composeInnerPage(
        page,
        await readPageImage(userId, bookId, page),
        inner.length,
      ),
    );
  }
  if (back) {
    pageImages.push(
      await composeBackPage(back, await readPageImage(userId, bookId, back)),
    );
  }

  for (const image of pageImages) {
    const embedded = await pdf.embedJpg(image);
    const pdfPage = pdf.addPage([800, 600]);
    pdfPage.drawImage(embedded, { x: 0, y: 0, width: 800, height: 600 });
  }

  return {
    book,
    fileName: buildBookArchiveFileName(book).replace(/\.zip$/, ".pdf"),
    pdf: Buffer.from(await pdf.save()),
  };
}
