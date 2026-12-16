import "server-only";

import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { createWorkspaceId } from "@/lib/content-id";
import { getDatabase, nowIso } from "@/lib/db/sqlite";
import {
  BOOK_FONT_MAX_LICENSE_LENGTH,
  BOOK_FONT_MAX_NAME_LENGTH,
  BOOK_FONT_UPLOAD_LIMITS,
  BOOK_FONT_USAGE_LABELS,
  detectFontFormat,
  describeRejectedFont,
  formatFontSize,
  type BookFontFormat,
  type BookFontUsage,
  type FontAuditRecord,
} from "@/lib/fonts/font-catalog";
import { prepareFontconfig } from "@/lib/fonts/font-fontconfig";
import { parseFontBuffer } from "@/lib/fonts/font-parse";
import { getFontsRoot, uploadedFontDirectory } from "@/lib/fonts/font-paths";

/**
 * Uploaded fonts live under `<data>/fonts/<id>/`, one directory per font:
 *
 *   font.ttf | font.otf | font.woff2   bytes served to the browser
 *   pdf.ttf                           fontconfig-readable copy (WOFF2 uploads)
 *   font.json                         source, sha256, install time, licence record
 *   LICENSE                           optional licence text supplied at upload
 *
 * The directory is built in a hidden staging folder and only becomes visible
 * with one `rename`, so a failed upload never leaves a half-installed font and
 * never touches the fonts that are already installed.
 */

export const FONT_METADATA_FILE = "font.json";
export const FONT_LICENSE_FILE = "LICENSE";

export class FontUploadError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = "UserInputError";
  }
}

export interface StoredFontMetadata {
  version: 1;
  id: string;
  name: string;
  family: string;
  postscriptName: string;
  format: BookFontFormat;
  usage: BookFontUsage;
  kind: "serif" | "sans";
  fileName: string;
  /** Fontconfig-readable copy; only set for WOFF2 uploads. */
  pdfFileName: string | null;
  sizeBytes: number;
  sha256: string;
  glyphCount: number;
  cjkCoverage: number;
  installedAt: string;
  source: "upload";
  enabled: boolean;
  licenseConfirmedAt: string;
  licenseConfirmedBy: string;
  licenseFileName: string | null;
}

export interface InstallFontInput {
  stream: ReadableStream<Uint8Array>;
  fileName: string;
  name?: string;
  usage: BookFontUsage;
  /** Fallback family class used when the font is missing or disabled. */
  kind?: "serif" | "sans";
  licenseConfirmed: boolean;
  licenseText?: string;
  actor: string;
}

function maxBytesFor(usage: BookFontUsage) {
  return BOOK_FONT_UPLOAD_LIMITS[usage] ?? BOOK_FONT_UPLOAD_LIMITS.body;
}

async function writeStreamWithLimit(
  stream: ReadableStream<Uint8Array>,
  target: string,
  usage: BookFontUsage,
) {
  const limit = maxBytesFor(usage);
  const handle = await fsp.open(target, "w", 0o600);
  const hash = crypto.createHash("sha256");
  const header = Buffer.alloc(4);
  let headerFilled = 0;
  let bytes = 0;
  const reader = stream.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value?.byteLength) continue;
      const chunk = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
      // Stop at the cap instead of buffering the whole body in memory.
      if (bytes + chunk.byteLength > limit) {
        await reader.cancel().catch(() => undefined);
        throw new FontUploadError(
          `字体文件超过${BOOK_FONT_USAGE_LABELS[usage]}上限 ${formatFontSize(limit)}，已拒绝本次上传。`,
          413,
        );
      }
      if (headerFilled < header.length) {
        const take = Math.min(header.length - headerFilled, chunk.byteLength);
        chunk.copy(header, headerFilled, 0, take);
        headerFilled += take;
        if (headerFilled === header.length && !detectFontFormat(header)) {
          await reader.cancel().catch(() => undefined);
          throw new FontUploadError(describeRejectedFont(header), 415);
        }
      }
      hash.update(chunk);
      bytes += chunk.byteLength;
      await handle.write(chunk);
    }
    await handle.sync();
  } finally {
    await handle.close().catch(() => undefined);
  }
  if (!bytes) throw new FontUploadError("上传的字体文件是空的。", 400);
  return { bytes, sha256: hash.digest("hex"), header };
}

function readMetadataFile(directory: string): StoredFontMetadata | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(directory, FONT_METADATA_FILE), "utf8"));
    if (!parsed || typeof parsed !== "object" || typeof parsed.id !== "string") return null;
    return parsed as StoredFontMetadata;
  } catch {
    return null;
  }
}

function writeMetadataFile(directory: string, metadata: StoredFontMetadata) {
  const target = path.join(directory, FONT_METADATA_FILE);
  const temporary = `${target}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(metadata, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(temporary, target);
}

/** Every installed upload whose files are still present, oldest first. */
export function readUploadedFonts(): StoredFontMetadata[] {
  const root = getFontsRoot();
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const fonts: StoredFontMetadata[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const metadata = readMetadataFile(path.join(root, entry.name));
    if (!metadata) continue;
    const directory = path.join(root, entry.name);
    if (!fs.existsSync(path.join(directory, metadata.fileName))) continue;
    fonts.push({ ...metadata, id: entry.name });
  }
  return fonts.sort((left, right) => left.installedAt.localeCompare(right.installedAt));
}

export function readUploadedFont(id: string): StoredFontMetadata | null {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) return null;
  return readUploadedFonts().find((font) => font.id === id) ?? null;
}

/** Bytes used to serve the font to the browser. */
export function readUploadedFontFile(metadata: StoredFontMetadata) {
  return fs.readFileSync(path.join(uploadedFontDirectory(metadata.id), metadata.fileName));
}

export async function installUploadedFont(input: InstallFontInput): Promise<StoredFontMetadata> {
  if (input.usage !== "title" && input.usage !== "body") {
    throw new FontUploadError("请选择字体用途（标题类或正文类）。");
  }
  const usage = input.usage;
  if (!input.licenseConfirmed) {
    throw new FontUploadError("请先勾选「已获得自托管与商用授权」，否则不能安装字体。");
  }
  const licenseText = (input.licenseText ?? "").trim();
  if (licenseText.length > BOOK_FONT_MAX_LICENSE_LENGTH) {
    throw new FontUploadError(`授权说明不能超过 ${BOOK_FONT_MAX_LICENSE_LENGTH} 字。`);
  }

  const root = getFontsRoot();
  await fsp.mkdir(root, { recursive: true, mode: 0o700 });
  const staging = path.join(root, `.upload-${crypto.randomUUID()}`);
  await fsp.mkdir(staging, { recursive: true, mode: 0o700 });

  let installed = false;
  try {
    const uploaded = path.join(staging, "upload.bin");
    const { bytes, sha256, header } = await writeStreamWithLimit(input.stream, uploaded, usage);
    const format = detectFontFormat(header);
    if (!format) throw new FontUploadError(describeRejectedFont(header), 415);

    const fileName = `font.${format}`;
    await fsp.rename(uploaded, path.join(staging, fileName));

    let pdfFileName: string | null = null;
    if (format === "woff2") {
      // fontconfig (and therefore the PDF renderer) cannot read WOFF2: keep a
      // decompressed copy for exports while the browser gets the small file.
      try {
        const { default: wawoff2 } = await import("wawoff2");
        const decompressed = await wawoff2.decompress(await fsp.readFile(path.join(staging, fileName)));
        pdfFileName = "pdf.ttf";
        await fsp.writeFile(path.join(staging, pdfFileName), Buffer.from(decompressed), { mode: 0o600 });
      } catch {
        throw new FontUploadError("WOFF2 字体无法转换为 TTF，请改用 TTF/OTF 上传。", 415);
      }
    }

    const parsed = parseFontBuffer(await fsp.readFile(path.join(staging, fileName)));
    const duplicates = readUploadedFonts().filter(
      (font) => font.postscriptName.toLowerCase() === parsed.postscriptName.toLowerCase(),
    );
    if (duplicates.length) {
      throw new FontUploadError(`相同字体已安装（${duplicates[0].name}），无需重复上传。`, 409);
    }

    const name = (input.name ?? "").trim().slice(0, BOOK_FONT_MAX_NAME_LENGTH) || parsed.family;
    const installedAt = nowIso();
    const metadata: StoredFontMetadata = {
      version: 1,
      id: createWorkspaceId("font"),
      name,
      family: parsed.family,
      postscriptName: parsed.postscriptName,
      format: parsed.format,
      usage,
      kind: input.kind === "sans" ? "sans" : input.kind === "serif" ? "serif" : usage === "body" ? "serif" : "sans",
      fileName,
      pdfFileName,
      sizeBytes: bytes,
      sha256,
      glyphCount: parsed.glyphCount,
      cjkCoverage: parsed.cjkCoverage,
      installedAt,
      source: "upload",
      enabled: true,
      licenseConfirmedAt: installedAt,
      licenseConfirmedBy: input.actor,
      licenseFileName: licenseText ? FONT_LICENSE_FILE : null,
    };

    if (licenseText) {
      await fsp.writeFile(path.join(staging, FONT_LICENSE_FILE), `${licenseText}\n`, { mode: 0o600 });
    }
    writeMetadataFile(staging, metadata);

    const destination = uploadedFontDirectory(metadata.id);
    if (fs.existsSync(destination)) {
      throw new FontUploadError("字体目录已存在，请重试。", 409);
    }
    // The single visible step: either the whole directory appears or nothing does.
    await fsp.rename(staging, destination);
    installed = true;

    recordFontAudit({
      fontId: metadata.id,
      action: "upload",
      actor: input.actor,
      detail: `${metadata.name}（${metadata.family}，${metadata.format.toUpperCase()}，${formatFontSize(bytes)}，来源文件 ${input.fileName || "未命名"}，授权确认于 ${installedAt}）`,
    });
    try {
      prepareFontconfig();
    } catch (cause) {
      console.warn("[fonts] 无法写入 fonts.conf", cause);
    }
    return metadata;
  } finally {
    if (!installed) await fsp.rm(staging, { recursive: true, force: true }).catch(() => undefined);
  }
}

export function setUploadedFontEnabled(id: string, enabled: boolean, actor: string) {
  const metadata = readUploadedFont(id);
  if (!metadata) throw new FontUploadError("字体不存在或已被删除。", 404);
  const next: StoredFontMetadata = { ...metadata, enabled };
  writeMetadataFile(uploadedFontDirectory(id), next);
  recordFontAudit({
    fontId: id,
    action: enabled ? "enable" : "disable",
    actor,
    detail: `${metadata.name}${enabled ? "已启用" : "已停用，已发布绘本将回落默认字体"}`,
  });
  return next;
}

export async function deleteUploadedFont(id: string, actor: string) {
  const metadata = readUploadedFont(id);
  if (!metadata) throw new FontUploadError("字体不存在或已被删除。", 404);
  const directory = uploadedFontDirectory(id);
  // Rename first so the font disappears atomically even if the delete is slow.
  const trash = path.join(getFontsRoot(), `.trash-${crypto.randomUUID()}`);
  await fsp.rename(directory, trash);
  await fsp.rm(trash, { recursive: true, force: true }).catch(() => undefined);
  recordFontAudit({
    fontId: id,
    action: "delete",
    actor,
    detail: `${metadata.name}已删除，已发布绘本将回落默认字体`,
  });
}

/**
 * Best effort: fonts keep working when the audit table is unavailable, and
 * unit tests without an isolated database never touch the developer's DB.
 */
export function recordFontAudit(input: { fontId: string; action: string; actor: string; detail: string }) {
  if (process.env.NODE_ENV === "test" && !process.env.STORYBLOOM_DB_PATH) return;
  try {
    getDatabase()
      .prepare(
        `INSERT INTO font_audit (font_id, action, actor, detail, created_at) VALUES (?, ?, ?, ?, ?)`,
      )
      .run(input.fontId, input.action, input.actor, input.detail, nowIso());
  } catch (cause) {
    console.warn("[fonts] 无法写入字体审计", cause);
  }
}

export function listFontAudit(limit = 10): FontAuditRecord[] {
  if (process.env.NODE_ENV === "test" && !process.env.STORYBLOOM_DB_PATH) return [];
  try {
    const rows = getDatabase()
      .prepare(
        `SELECT id, font_id, action, actor, detail, created_at FROM font_audit ORDER BY id DESC LIMIT ?`,
      )
      .all(limit) as Array<{
        id: number;
        font_id: string;
        action: string;
        actor: string;
        detail: string;
        created_at: string;
      }>;
    return rows.map((row) => ({
      id: row.id,
      fontId: row.font_id,
      action: row.action,
      actor: row.actor,
      detail: row.detail,
      createdAt: row.created_at,
    }));
  } catch {
    return [];
  }
}
