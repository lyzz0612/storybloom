import "server-only";

import fs from "node:fs";
import path from "node:path";
import { BOOK_FONT_STACKS, type BookPageElementId, type BookPageSnapshot, type BookStyleTokens, type BookThemeFont } from "@/lib/book-layout";
import {
  BOOK_BUILTIN_FONTS,
  bookFontStack,
  bookFontWebFamily,
  type BookFontEntry,
  type BookFontFormat,
  type BookFontOption,
} from "@/lib/fonts/font-catalog";
import { fontconfigStatus, requiresRestartForPdf } from "@/lib/fonts/font-fontconfig";
import { getBuiltinFontRoot } from "@/lib/fonts/font-paths";
import { readUploadedFont, readUploadedFontFile, readUploadedFonts, type StoredFontMetadata } from "@/lib/fonts/font-store";

/**
 * The single font registry consumed by the admin console, the layout presets,
 * the draft cover editor, the web reader and the PDF exporter: the four
 * built-in faces plus everything the admin uploaded, in one list.
 */

function builtinInstalledAt(file: string) {
  try {
    return fs.statSync(file).mtime.toISOString();
  } catch {
    return "1970-01-01T00:00:00.000Z";
  }
}

function builtinEntries(): BookFontEntry[] {
  return BOOK_BUILTIN_FONTS.flatMap((font) => {
    const file = path.join(getBuiltinFontRoot(), font.file);
    // A trimmed image without assets/fonts simply hides the face instead of
    // breaking the admin list (and published books fall back in the browser).
    if (!fs.existsSync(file)) return [];
    const installedAt = builtinInstalledAt(file);
    const requiresRestart = requiresRestartForPdf({ installedAt, source: "builtin" });
    return [{
      id: font.id,
      name: font.name,
      family: font.family,
      postscriptName: font.postscriptName,
      format: font.format,
      usage: font.usage,
      kind: font.kind,
      source: "builtin" as const,
      glyphCount: font.glyphCount,
      cjkCoverage: 1,
      sizeBytes: font.sizeBytes,
      sha256: "",
      installedAt,
      enabled: true,
      hasLicenseFile: false,
      webFamily: bookFontWebFamily(font.id),
      stack: bookFontStack(font.id, font.family, font.kind),
      fileUrl: `/api/fonts/${encodeURIComponent(font.id)}`,
      pdfReady: !requiresRestart,
      pdfRequiresRestart: requiresRestart,
    }];
  });
}

function uploadEntry(font: StoredFontMetadata): BookFontEntry {
  const requiresRestart = requiresRestartForPdf({ installedAt: font.installedAt, source: "upload" })
    || (font.format === "woff2" && !font.pdfFileName);
  return {
    id: font.id,
    name: font.name,
    family: font.family,
    postscriptName: font.postscriptName,
    format: font.format,
    usage: font.usage,
    kind: font.kind,
    source: "upload",
    glyphCount: font.glyphCount,
    cjkCoverage: font.cjkCoverage,
    sizeBytes: font.sizeBytes,
    sha256: font.sha256,
    installedAt: font.installedAt,
    enabled: font.enabled,
    hasLicenseFile: Boolean(font.licenseFileName),
    licenseConfirmedAt: font.licenseConfirmedAt,
    licenseConfirmedBy: font.licenseConfirmedBy,
    webFamily: bookFontWebFamily(font.id),
    stack: bookFontStack(font.id, font.family, font.kind),
    fileUrl: `/api/fonts/${encodeURIComponent(font.id)}`,
    pdfReady: !requiresRestart,
    pdfRequiresRestart: requiresRestart,
  };
}

export function listBookFonts(options: { includeDisabled?: boolean } = {}): BookFontEntry[] {
  const fonts = [...builtinEntries(), ...readUploadedFonts().map(uploadEntry)];
  return options.includeDisabled ? fonts : fonts.filter((font) => font.enabled);
}

export function resolveBookFont(id: string | null | undefined): BookFontEntry | null {
  if (!id) return null;
  return listBookFonts({ includeDisabled: true }).find((font) => font.id === id) ?? null;
}

export function listBookFontOptions(): BookFontOption[] {
  return listBookFonts().map((font) => ({
    id: font.id,
    name: font.name,
    family: font.family,
    format: font.format,
    usage: font.usage,
    kind: font.kind,
    source: font.source,
    glyphCount: font.glyphCount,
    cjkCoverage: font.cjkCoverage,
    sizeBytes: font.sizeBytes,
    stack: font.stack,
    webFamily: font.webFamily,
    fileUrl: font.fileUrl,
  }));
}

/** Stack for a font id; unknown or disabled ids fall back to the legacy stack. */
export function bookFontStackForId(fontId: string | null | undefined, kind: BookThemeFont) {
  const entry = resolveBookFont(fontId);
  return entry?.enabled ? entry.stack : BOOK_FONT_STACKS[kind];
}

/** Fills `fontStack` from the registry so a browser render needs no lookup. */
export function withResolvedFontStack<T extends BookStyleTokens>(tokens: T): T {
  if (!tokens.fontId) return tokens;
  return { ...tokens, fontStack: bookFontStackForId(tokens.fontId, tokens.font) };
}

/**
 * Resolves the page stack and every element stack, because each cover/back
 * element can pick its own registry font. Frozen into the published snapshot.
 */
export function withResolvedPageFonts<T extends BookPageSnapshot>(page: T): T {
  const resolved = withResolvedFontStack(page);
  if (!resolved.elements) return resolved;
  const elements = { ...resolved.elements };
  for (const id of Object.keys(elements) as BookPageElementId[]) {
    const element = elements[id];
    if (!element.fontId) continue;
    elements[id] = { ...element, fontStack: bookFontStackForId(element.fontId, element.font) };
  }
  return { ...resolved, elements };
}

/** Bytes for the web route; null when the font is gone or disabled. */
export function readFontSourceForWeb(id: string): { data: Buffer; format: BookFontFormat; version: string } | null {
  const entry = resolveBookFont(id);
  if (!entry?.enabled) return null;
  if (entry.source === "builtin") {
    const definition = BOOK_BUILTIN_FONTS.find((font) => font.id === entry.id);
    if (!definition) return null;
    try {
      return {
        data: fs.readFileSync(path.join(getBuiltinFontRoot(), definition.file)),
        format: definition.format,
        version: `builtin-${definition.sizeBytes}`,
      };
    } catch {
      return null;
    }
  }
  const stored = readUploadedFont(id);
  if (!stored) return null;
  return {
    data: readUploadedFontFile(stored),
    format: stored.format,
    version: stored.sha256.slice(0, 16),
  };
}

export function fontExportStatus() {
  const status = fontconfigStatus();
  const uploaded = readUploadedFonts();
  const pending = uploaded.filter((font) => requiresRestartForPdf({ installedAt: font.installedAt, source: "upload" }));
  return {
    ...status,
    /** Uploaded fonts that only reach PDF/cover export after a restart. */
    pendingPdfFonts: pending.map((font) => ({ id: font.id, name: font.name })),
  };
}
