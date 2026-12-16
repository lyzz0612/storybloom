import "server-only";

import { create } from "fontkit";
import {
  COMMON_CJK_SAMPLE,
  BOOK_FONT_CJK_COVERAGE_THRESHOLD,
  describeRejectedFont,
  detectFontFormat,
  type BookFontFormat,
} from "./font-catalog";

/**
 * Reads the facts the admin console shows after an upload. Everything here is
 * derived from the font binary itself: the file extension is never trusted.
 */

export class FontParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UserInputError";
  }
}

export interface ParsedFont {
  format: BookFontFormat;
  family: string;
  postscriptName: string;
  glyphCount: number;
  /** Share of the 500 most common Chinese characters the file can draw. */
  cjkCoverage: number;
}

function headerOf(buffer: Uint8Array) {
  return buffer.subarray(0, Math.min(16, buffer.byteLength));
}

/** Throws a readable FontParseError when the buffer is not a font we accept. */
export function parseFontBuffer(buffer: Uint8Array): ParsedFont {
  const format = detectFontFormat(headerOf(buffer));
  if (!format) throw new FontParseError(describeRejectedFont(headerOf(buffer)));

  let font: ReturnType<typeof create>;
  try {
    font = create(buffer instanceof Buffer ? buffer : Buffer.from(buffer));
  } catch {
    throw new FontParseError("字体文件已损坏或无法解析，请从授权渠道重新下载后再上传。");
  }
  if (!font || typeof (font as { familyName?: unknown }).familyName !== "string") {
    throw new FontParseError("字体文件缺少字体名称等基本信息，无法用于排版。");
  }

  const parsed = font as unknown as {
    familyName: string;
    postscriptName?: string;
    numGlyphs: number;
    hasGlyphForCodePoint: (codePoint: number) => boolean;
  };
  const family = parsed.familyName.trim();
  if (!family) throw new FontParseError("字体文件缺少字体族名称（family），无法用于排版。");
  if (!Number.isFinite(parsed.numGlyphs) || parsed.numGlyphs <= 0) {
    throw new FontParseError("字体文件没有可用的字形，可能已损坏。");
  }

  const glyphs = [...COMMON_CJK_SAMPLE];
  let covered = 0;
  for (const glyph of glyphs) {
    try {
      if (parsed.hasGlyphForCodePoint(glyph.codePointAt(0)!)) covered += 1;
    } catch {
      // A broken cmap entry counts as "not covered" instead of failing the upload.
    }
  }

  return {
    format,
    family,
    postscriptName: (parsed.postscriptName || family).trim(),
    glyphCount: parsed.numGlyphs,
    cjkCoverage: Number((covered / glyphs.length).toFixed(3)),
  };
}

/** Uploads below the threshold are usually latin-only faces: warn, don't block. */
export function coversCommonChinese(parsed: ParsedFont) {
  return parsed.cjkCoverage >= BOOK_FONT_CJK_COVERAGE_THRESHOLD;
}
