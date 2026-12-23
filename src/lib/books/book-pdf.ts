import "server-only";

import { PDFDocument, degrees } from "pdf-lib";
import sharp from "sharp";
import {
  buildBookArchiveFileName,
  bookAssetName,
  type PublishedBook,
  type PublishedBookPage,
} from "@/lib/books/book-model";
import { getBook } from "@/lib/books/book-store";
import { imposeBooklet, type BookletDuplex } from "@/lib/books/book-imposition";
import { readMediaObject } from "@/lib/media/media-store";
import {
  BOOK_FONT_STACKS,
  BOOK_LAYOUT,
  DEFAULT_BOOK_FONT_SIZES,
  bookPageElements,
  bookPageSnapshot,
  sequenceBookPages,
  type BookElementStyle,
  type BookLayoutSnapshot,
  type BookSequenceEntry,
  type BookStyleTokens,
} from "@/lib/book-layout";
import { resolvePdfFontSelection } from "@/lib/fonts/font-pdf";

/**
 * Builds a shareable picture-book PDF from a published book. Every page is
 * composed into one A5 image with sharp + SVG (so Chinese text uses the host
 * font stack instead of an embedded font), then the PDF is just full-page
 * JPEGs. The geometry comes from book-layout.ts, the same numbers the browser
 * page renderer uses.
 */

const BOOK_BUCKET = "books";
const DPI = 200;
const PX_MM = DPI / 25.4;
const PAGE_W = Math.round(BOOK_LAYOUT.pageWidthMm * PX_MM); // 1165
const PAGE_H = Math.round(BOOK_LAYOUT.pageHeightMm * PX_MM); // 1654
const MARGIN = Math.round(BOOK_LAYOUT.marginMm * PX_MM); // 79
const IMG_W = PAGE_W - MARGIN * 2; // 1007
const IMG_H = Math.round(BOOK_LAYOUT.imageHeightMm * PX_MM); // 1181
const TEXT_TOP = MARGIN + IMG_H;
const TEXT_BOTTOM = PAGE_H - MARGIN;
const TEXT_HEIGHT = TEXT_BOTTOM - TEXT_TOP;
const TEXT_CENTER = (TEXT_TOP + TEXT_BOTTOM) / 2;
const PT_TO_PX = DPI / 72;
const TEXT_MAX_WIDTH = IMG_W - 40;

const A5_WIDTH_PT = (BOOK_LAYOUT.pageWidthMm / 25.4) * 72; // 419.53
const A5_HEIGHT_PT = (BOOK_LAYOUT.pageHeightMm / 25.4) * 72; // 595.28
/** Two A5 pages side by side fill an A4 sheet, with 0.5mm of slack. */
const A4_WIDTH_PT = (297 / 25.4) * 72; // 841.89
const A4_HEIGHT_PT = (210 / 25.4) * 72; // 595.28

/** The inner-page number lives in the bottom margin, clear of the text block. */
const PAGE_NUMBER_PT = 7;
const PAGE_NUMBER_SIZE = Math.round(PT_TO_PX * PAGE_NUMBER_PT);
const PAGE_NUMBER_BASELINE = PAGE_H - Math.round(PAGE_NUMBER_SIZE * 2.6);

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
}

function charWidth(ch: string) {
  if (/[\u3000-\u303f\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(ch)) {
    return 1;
  }
  if (/\s/.test(ch)) return 0.35;
  return 0.56;
}

function isAsciiWordChar(ch: string) {
  return /[A-Za-z0-9'’-]/.test(ch);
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

/**
 * Shrinks the font until the whole text fits the available area. Text is
 * never truncated: if it is still too long at the minimum size it keeps
 * shrinking below it so every character remains on the page.
 */
export function fitBookText(
  text: string,
  options: {
    maxWidth?: number;
    maxHeight?: number;
    maxSize?: number;
    minSize?: number;
    lineHeightRatio?: number;
  } = {},
): FittedText {
  const maxWidth = options.maxWidth ?? TEXT_MAX_WIDTH;
  const maxHeight = options.maxHeight ?? TEXT_HEIGHT;
  const maxSize = Math.round(options.maxSize ?? DEFAULT_BOOK_FONT_SIZES.body * PT_TO_PX);
  const floor = Math.max(1, Math.round(options.minSize ?? 8));
  const ratio = options.lineHeightRatio ?? 1.75;

  if (!text.trim()) {
    return { size: maxSize, lineHeight: Math.round(maxSize * ratio), lines: [] };
  }

  for (let size = maxSize; size >= floor; size -= 1) {
    const lines = wrapBookText(text, size, maxWidth);
    if (!lines.length) return { size, lineHeight: Math.round(size * ratio), lines };
    const lineHeight = Math.round(size * ratio);
    if (lines.length * lineHeight <= maxHeight) {
      return { size, lineHeight, lines };
    }
  }

  for (let size = floor - 1; size >= 1; size -= 1) {
    const lines = wrapBookText(text, size, maxWidth);
    const lineHeight = Math.max(1, Math.round(size * ratio));
    if (!lines.length || lines.length * lineHeight <= maxHeight) {
      return { size, lineHeight, lines };
    }
  }
  const lines = wrapBookText(text, 1, maxWidth);
  return { size: 1, lineHeight: 1, lines };
}

function escapeXml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function textBlockSvg(
  fitted: FittedText,
  input: {
    x: number;
    y: number;
    fill: string;
    anchor?: "start" | "middle" | "end";
    weight?: number;
    letterSpacing?: number;
    fontFamily: string;
  },
) {
  const tspans = fitted.lines
    .map(
      (line, index) =>
        `<tspan x="${input.x}" y="${input.y + index * fitted.lineHeight}">${escapeXml(line)}</tspan>`,
    )
    .join("");
  return `<text font-family="${escapeXml(input.fontFamily)}" font-size="${fitted.size}" font-weight="${input.weight ?? 400}" fill="${input.fill}" text-anchor="${input.anchor ?? "start"}"${input.letterSpacing ? ` letter-spacing="${input.letterSpacing}"` : ""} xml:space="preserve">${tspans}</text>`;
}

function fitSingleLine(text: string, maxWidth: number, maxSize: number, minSize: number) {
  for (let size = maxSize; size >= minSize; size -= 1) {
    const width = Array.from(text).reduce((total, ch) => total + charWidth(ch) * size, 0);
    if (width <= maxWidth) return size;
  }
  return minSize;
}

function svg(width: number, height: number, body: string) {
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${body}</svg>`,
  );
}

async function containImage(data: Buffer, width: number, height: number) {
  return sharp(data, { limitInputPixels: 30_000_000 })
    .rotate()
    .resize({
      width,
      height,
      fit: "contain",
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png()
    .toBuffer();
}

/**
 * The cover and the back cover share one art slot: the full A5 page, filled
 * with `cover` semantics so the illustration never leaves a letterboxed band
 * around the page. Only inner pages letterbox into their shorter slot.
 */
const PAGE_ART = { left: 0, top: 0, width: PAGE_W, height: PAGE_H } as const;

async function fullPageArt(data: Buffer) {
  return sharp(data, { limitInputPixels: 30_000_000 })
    .rotate()
    .resize({ width: PAGE_ART.width, height: PAGE_ART.height, fit: "cover" })
    .png()
    .toBuffer();
}

async function renderPage(background: string, layers: sharp.OverlayOptions[]) {
  return sharp({
    create: { width: PAGE_W, height: PAGE_H, channels: 3, background },
  })
    .composite(layers)
    .jpeg({ quality: 88, chromaSubsampling: "4:4:4" })
    .toBuffer();
}

async function composeBlankPage(theme: BookStyleTokens) {
  return renderPage(theme.paper, []);
}

/**
 * Inner pages are numbered from 1 in reading order; covers never carry a
 * number. In a left-bound saddle stitch the first inner page is a right-hand
 * page, so odd numbers fall on the recto the way print convention expects.
 */
function pageNumberSvg(value: number, fill: string, fontFamily: string) {
  return `<text x="${PAGE_W / 2}" y="${PAGE_NUMBER_BASELINE}" text-anchor="middle" font-family="${escapeXml(fontFamily)}" font-size="${PAGE_NUMBER_SIZE}" fill="${fill}" fill-opacity="0.55">${value}</text>`;
}

export async function composeInnerPage(
  page: PublishedBookPage,
  image: Buffer | null,
  theme: BookStyleTokens,
  fontFamily = BOOK_FONT_STACKS[theme.font],
  pageNumber?: number,
) {
  const layers: sharp.OverlayOptions[] = [];
  if (image) {
    layers.push({
      input: await containImage(image, IMG_W, IMG_H),
      left: MARGIN,
      top: MARGIN,
    });
  }
  const fitted = fitBookText(page.text, {
    maxWidth: TEXT_MAX_WIDTH,
    maxHeight: TEXT_HEIGHT,
    maxSize: Math.round(PT_TO_PX * theme.sizes.body),
  });
  const totalH = fitted.lines.length * fitted.lineHeight;
  const firstCenter = TEXT_CENTER - totalH / 2 + fitted.lineHeight / 2;
  const firstBaseline = firstCenter + fitted.size * 0.35;
  const overlay = textBlockSvg(fitted, {
    x: PAGE_W / 2,
    y: firstBaseline,
    fill: theme.ink,
    anchor: "middle",
    fontFamily,
  });
  const footer = pageNumber === undefined ? "" : pageNumberSvg(pageNumber, theme.ink, fontFamily);
  layers.push({ input: svg(PAGE_W, PAGE_H, overlay + footer), left: 0, top: 0 });
  return renderPage(theme.paper, layers);
}

/** Cover / back-cover label text and pixel font sizes derived from a snapshot. */
export function bookPdfLabelLayout(layout: BookLayoutSnapshot) {
  const elements = bookPageElements(bookPageSnapshot(layout, "back"));
  return {
    text: (elements.backLabel.text ?? layout.label.text).trim(),
    note: (elements.backNote.text ?? layout.label.note).trim(),
    brandSize: Math.round(PT_TO_PX * elements.backLabel.size),
    noteSize: Math.round(PT_TO_PX * elements.backNote.size),
  };
}

/** Resolves the SVG family of one element; the PDF falls back per element. */
type ElementFontResolver = (element: BookElementStyle) => string;

function defaultElementFont(element: BookElementStyle) {
  return element.fontStack ?? BOOK_FONT_STACKS[element.font];
}

/**
 * Draws one text element at its percentage anchor. `x`/`y` are the same numbers
 * the browser uses in bookElementCss, so a slider moves the text identically in
 * the canvas, the reader and the exported PDF.
 */
function elementSvg(element: BookElementStyle, fallbackText: string, fontFamily: string) {
  const value = (element.text ?? fallbackText).trim();
  if (!value) return "";
  const centerX = (element.x / 100) * PAGE_W;
  const centerY = (element.y / 100) * PAGE_H;
  const maxWidth = element.align === "center"
    ? PAGE_W - MARGIN * 2
    : Math.max(120, PAGE_W - MARGIN - centerX);
  const fitted = fitBookText(value, {
    maxWidth,
    maxHeight: Math.round(PT_TO_PX * element.size * element.lineHeight * 8),
    maxSize: Math.round(PT_TO_PX * element.size),
    minSize: 6,
    lineHeightRatio: element.lineHeight,
  });
  const blockHeight = fitted.lines.length * fitted.lineHeight;
  const top = centerY - blockHeight / 2;
  return textBlockSvg(fitted, {
    // The browser centres the text in its line box; match that baseline.
    y: top + fitted.size * (element.lineHeight / 2 + 0.35),
    x: centerX,
    fill: element.color,
    anchor: element.align === "center" ? "middle" : "start",
    weight: element.weight,
    letterSpacing: element.tracking ? element.tracking * fitted.size : undefined,
    fontFamily,
  });
}

export async function composeCover(
  book: PublishedBook,
  page: PublishedBookPage | undefined,
  image: Buffer | null,
  layout: BookLayoutSnapshot,
  elementFont: ElementFontResolver = defaultElementFont,
) {
  const elements = bookPageElements(layout);
  const layers: sharp.OverlayOptions[] = [];
  if (image) {
    layers.push({
      input: await fullPageArt(image),
      left: PAGE_ART.left,
      top: PAGE_ART.top,
    });
  }
  const overlay = `
    <defs>
      <linearGradient id="cover-fade" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0.45" stop-color="#070c16" stop-opacity="0"/>
        <stop offset="1" stop-color="#070c16" stop-opacity="0.72"/>
      </linearGradient>
    </defs>
    <rect width="${PAGE_W}" height="${PAGE_H}" fill="url(#cover-fade)"/>
    ${elementSvg(elements.coverTitle, page?.text.trim() || book.title, elementFont(elements.coverTitle))}
    ${elementSvg(elements.coverSummary, book.summary, elementFont(elements.coverSummary))}
    ${elementSvg(elements.coverLabel, layout.label.text, elementFont(elements.coverLabel))}
  `;
  layers.push({ input: svg(PAGE_W, PAGE_H, overlay), left: 0, top: 0 });
  return renderPage("#101826", layers);
}

export async function composeBackPage(
  book: PublishedBook,
  page: PublishedBookPage | undefined,
  image: Buffer | null,
  theme: BookLayoutSnapshot,
  elementFont: ElementFontResolver = defaultElementFont,
) {
  const elements = bookPageElements(theme);
  const layers: sharp.OverlayOptions[] = [];
  if (image) {
    layers.push({
      input: await fullPageArt(image),
      left: PAGE_ART.left,
      top: PAGE_ART.top,
    });
  }
  const ruleY = PAGE_H - MARGIN - 214;

  // The art is full-bleed on the back cover too, so the paper fades in towards
  // the bottom to keep the copy and the ISBN area readable.
  const shade = image
    ? `<defs>
        <linearGradient id="back-fade" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0.3" stop-color="${theme.paper}" stop-opacity="0"/>
          <stop offset="1" stop-color="${theme.paper}" stop-opacity="0.94"/>
        </linearGradient>
      </defs>
      <rect width="${PAGE_W}" height="${PAGE_H}" fill="url(#back-fade)"/>`
    : "";

  const isbn = book.isbn.trim();
  let isbnSvg = "";
  if (isbn) {
    const boxW = 246;
    const boxH = 132;
    const boxX = PAGE_W - MARGIN - boxW;
    const boxY = PAGE_H - MARGIN - 132;
    const textSize = fitSingleLine(isbn, boxW - 36, Math.round(PT_TO_PX * 7), 8);
    let bars = "";
    let seed = 12345;
    const rnd = () => ((seed = (seed * 9301 + 49297) % 233280), seed / 233280);
    let barX = boxX + 18;
    while (barX < boxX + boxW - 20) {
      const w = 2 + Math.floor(rnd() * 5);
      bars += `<rect x="${barX}" y="${boxY + 16}" width="${w}" height="66" fill="#2a2550"/>`;
      barX += w + 2 + Math.floor(rnd() * 4);
    }
    isbnSvg = `
      <rect x="${boxX}" y="${boxY}" width="${boxW}" height="${boxH}" rx="8" fill="#ffffff" stroke="${theme.accent}" stroke-width="2"/>
      ${bars}
      <text x="${boxX + boxW / 2}" y="${boxY + boxH - 18}" text-anchor="middle" font-family="Microsoft YaHei, sans-serif" font-size="${textSize}" fill="#6b5d4e">${escapeXml(isbn)}</text>
    `;
  }

  const overlay = `
    ${shade}
    ${elementSvg(elements.backText, page?.text.trim() || "", elementFont(elements.backText))}
    <line x1="${MARGIN}" y1="${ruleY}" x2="${PAGE_W - MARGIN}" y2="${ruleY}" stroke="${theme.accent}" stroke-opacity="0.4" stroke-width="2"/>
    ${elementSvg(elements.backLabel, theme.label.text, elementFont(elements.backLabel))}
    ${elementSvg(elements.backNote, theme.label.note, elementFont(elements.backNote))}
    ${isbnSvg}
  `;
  layers.push({ input: svg(PAGE_W, PAGE_H, overlay), left: 0, top: 0 });
  return renderPage(theme.paper, layers);
}

async function readPageImage(userId: string, bookId: string, page: PublishedBookPage) {
  if (!page.imageUrl) return null;
  const object = await readMediaObject(
    BOOK_BUCKET,
    `${userId}/${bookId}/${bookAssetName(page)}`,
  );
  return object?.data ?? null;
}

export type BookPdfOptions = {
  /**
   * Print as A4 sheets with two pages per side, to be folded and stapled.
   * `duplex` picks which way the back faces are turned.
   */
  booklet?: { duplex: BookletDuplex };
};

export async function buildBookPdf(userId: string, bookId: string, options: BookPdfOptions = {}) {
  const stored = getBook(userId, bookId);
  if (!stored) {
    throw new BookPdfError("BOOK_NOT_FOUND", "没有找到这本绘本。");
  }
  // Captured by renderEntry below, so it needs a non-null type.
  const book = stored;

  const ordered = [...book.pages].sort((a, b) => a.page - b.page);
  const theme = book.layoutStyle;
  const fontWarnings = new Set<string>();
  const fontFor = (tokens: BookStyleTokens) => {
    const selection = resolvePdfFontSelection(tokens);
    if (selection.fellBack && selection.warning) fontWarnings.add(selection.warning);
    return selection.family;
  };
  // Each element may carry its own face, so the fallback is resolved per element.
  const fontForElement = (element: BookElementStyle) => {
    const selection = resolvePdfFontSelection({
      paper: theme.paper,
      ink: theme.ink,
      accent: theme.accent,
      font: element.font,
      ...(element.fontId ? { fontId: element.fontId } : {}),
      ...(element.fontStack ? { fontStack: element.fontStack } : {}),
      sizes: theme.sizes,
    });
    if (selection.fellBack && selection.warning) fontWarnings.add(selection.warning);
    return selection.family;
  };
  const pdf = await PDFDocument.create();
  pdf.setTitle(book.title);
  pdf.setAuthor(book.layoutStyle.label.text.trim() || "StoryBloom");
  pdf.setCreator("StoryBloom");
  pdf.setProducer("StoryBloom");
  const created = new Date(book.createdAt);
  if (!Number.isNaN(created.getTime())) pdf.setCreationDate(created);

  const sequence = sequenceBookPages(ordered);
  // Numbering runs over the print sequence, so it survives imposition.
  let innerPages = 0;
  const numbers = sequence.map(entry =>
    !entry.blank && entry.page.kind === "inner" ? ++innerPages : undefined,
  );

  async function renderEntry(
    entry: BookSequenceEntry<PublishedBookPage>,
    pageNumber: number | undefined,
  ) {
    if (entry.blank) return composeBlankPage(theme);
    const image = await readPageImage(userId, bookId, entry.page);
    if (entry.page.kind === "cover") {
      return composeCover(book, entry.page, image, bookPageSnapshot(theme, "cover"), fontForElement);
    }
    if (entry.page.kind === "back") {
      return composeBackPage(book, entry.page, image, bookPageSnapshot(theme, "back"), fontForElement);
    }
    return composeInnerPage(entry.page, image, theme, fontFor(theme), pageNumber);
  }

  if (options.booklet) {
    const imposed = imposeBooklet(
      sequence.map((entry, index) => ({ entry, pageNumber: numbers[index] })),
      options.booklet.duplex,
    );
    for (const sheet of imposed) {
      for (const side of [sheet.front, sheet.back]) {
        const pdfPage = pdf.addPage([A4_WIDTH_PT, A4_HEIGHT_PT]);
        for (const [slot, item] of [[0, side.left], [1, side.right]] as const) {
          if (!item) continue;
          const embedded = await pdf.embedJpg(await renderEntry(item.entry, item.pageNumber));
          // A5 is half of A4 minus 0.5mm, so each page is centred in its half.
          const x = slot === 0
            ? (A4_WIDTH_PT / 2 - A5_WIDTH_PT) / 2
            : A4_WIDTH_PT / 2 + (A4_WIDTH_PT / 2 - A5_WIDTH_PT) / 2;
          const y = (A4_HEIGHT_PT - A5_HEIGHT_PT) / 2;
          if (side.rotate) {
            // Turning the whole side 180°: mirror the anchor, then rotate.
            pdfPage.drawImage(embedded, {
              x: A4_WIDTH_PT - x,
              y: A4_HEIGHT_PT - y,
              width: A5_WIDTH_PT,
              height: A5_HEIGHT_PT,
              rotate: degrees(180),
            });
          } else {
            pdfPage.drawImage(embedded, {
              x,
              y,
              width: A5_WIDTH_PT,
              height: A5_HEIGHT_PT,
            });
          }
        }
      }
    }
  } else {
    for (const [index, entry] of sequence.entries()) {
      const embedded = await pdf.embedJpg(await renderEntry(entry, numbers[index]));
      const pdfPage = pdf.addPage([A5_WIDTH_PT, A5_HEIGHT_PT]);
      pdfPage.drawImage(embedded, { x: 0, y: 0, width: A5_WIDTH_PT, height: A5_HEIGHT_PT });
    }
  }

  const baseName = buildBookArchiveFileName(book).replace(/\.zip$/, "");
  return {
    book,
    fileName: `${baseName}${options.booklet ? "-小册子" : ""}.pdf`,
    pdf: Buffer.from(await pdf.save()),
    /** Fonts that fell back to the default stack; export never fails on them. */
    fontWarnings: [...fontWarnings],
  };
}
