import { BOOK_FONT_STACKS, type BookPageElementId, type BookPageSnapshot, type BookThemeFont } from "@/lib/book-layout";

/**
 * Shared font catalogue used by the admin console, the draft cover editor and
 * the API routes. Keep this module free of `node:` imports (and of
 * `server-only`) so the browser can consume the same limits and naming rules.
 */

export type BookFontFormat = "ttf" | "otf" | "woff2";
/** Where a font came from: shipped with the image, or uploaded by the admin. */
export type BookFontSource = "builtin" | "upload";
/**
 * Upload classes. The class only decides the size cap and the suggested role:
 * title faces get a tight limit because they are drawn at a few large sizes,
 * while body faces must carry the whole CJK repertoire.
 */
export type BookFontUsage = "title" | "body";

export const BOOK_FONT_USAGE_LABELS: Record<BookFontUsage, string> = {
  title: "标题类",
  body: "正文类",
};

export const BOOK_FONT_FORMAT_LABELS: Record<BookFontFormat, string> = {
  ttf: "TrueType (TTF)",
  otf: "OpenType (OTF)",
  woff2: "Web (WOFF2)",
};

export const BOOK_FONT_UPLOAD_LIMITS: Record<BookFontUsage, number> = {
  title: 8 * 1024 * 1024,
  body: 30 * 1024 * 1024,
};

/** Kept small: the text travels in the upload query string and is audited. */
export const BOOK_FONT_MAX_LICENSE_LENGTH = 1000;
export const BOOK_FONT_MAX_NAME_LENGTH = 40;

/** A sample of the 500 most frequent Chinese characters, used for coverage. */
export const COMMON_CJK_SAMPLE =
  "的一是在不了有和人这中大为上个国我以要他时来用们生到作地于出就分对成会可主发年动同工也能下过子说产种面而方后多定行学法所民得经十三之进着等部度家电力里如水化高自二理起小物现实加量都两体制机当使点从业本去把性好应开它合还因由其些然前外天政四日那社义事平形相全表间样与关各重新线内数正心反你明看原又么利比或但质气第向道命此变条只没结解问意建月公无系军很情者最立代想已通并提直题党程展五果料象员革位入常文总次品式活设及管特件长求老头基资边流路级少图山统接知较将组见计别她手角期根论运农指几九区强放决西被干做必战先回则任取据处队南给色光门即保治北造百规热领七海口东导器压志世金增争济阶油思术极交受联什认六共权收证改清己美再采转更单风切打白教速花带安场身车例真务具万每目至达走积示议声报斗完类八离华名确才科张信马节话米整空元况今集温传土许步群广石记需段研界拉林律叫且究观越织装影算低持音众书布复容儿须际商非验连断深难近矿千周委素技备半办青省列习响约支般史感劳便团往酸历市克何除消构府称太准精值号率族维划选标写存候毛亲快效斯院查江型眼王按格养易置派层片始却专状育厂京识适属圆包火住调满县局照参红细引听该铁价严龙飞";

export const BOOK_FONT_CJK_COVERAGE_THRESHOLD = 0.7;

/**
 * The four fonts shipped with the image. `id` doubles as the storage folder
 * name (data/fonts/<id> for uploads) and is part of the frozen book.json, so
 * never rename one: add a new entry instead.
 */
export const BOOK_BUILTIN_FONTS = [
  {
    id: "lxgw-wenkai",
    name: "霞鹜文楷",
    family: "LXGW WenKai",
    postscriptName: "LXGWWenKai-Regular",
    file: "lxgw-wenkai/LXGWWenKai-Regular.ttf",
    format: "ttf",
    usage: "body",
    kind: "serif",
    glyphCount: 45881,
    sizeBytes: 24744500,
  },
  {
    id: "noto-serif-cjk-sc",
    name: "Noto Serif CJK SC",
    family: "Noto Serif CJK SC",
    postscriptName: "NotoSerifCJKsc-Regular",
    file: "noto-serif-cjk-sc/NotoSerifCJKsc-Regular.otf",
    format: "otf",
    usage: "body",
    kind: "serif",
    glyphCount: 65535,
    sizeBytes: 24543080,
  },
  {
    id: "noto-sans-cjk-sc",
    name: "Noto Sans CJK SC",
    family: "Noto Sans CJK SC",
    postscriptName: "NotoSansCJKsc-Regular",
    file: "noto-sans-cjk-sc/NotoSansCJKsc-Regular.otf",
    format: "otf",
    usage: "body",
    kind: "sans",
    glyphCount: 65535,
    sizeBytes: 16437364,
  },
  {
    id: "zcool-kuaile",
    name: "站酷快乐体",
    family: "ZCOOL KuaiLe",
    postscriptName: "ZCOOLKuaiLe-Regular",
    file: "zcool-kuaile/ZCOOLKuaiLe-Regular.ttf",
    format: "ttf",
    usage: "title",
    kind: "sans",
    glyphCount: 7055,
    sizeBytes: 1514968,
  },
] as const satisfies ReadonlyArray<{
  id: string;
  name: string;
  family: string;
  postscriptName: string;
  file: string;
  format: BookFontFormat;
  usage: BookFontUsage;
  kind: BookThemeFont;
  glyphCount: number;
  sizeBytes: number;
}>;

export type BookBuiltinFont = (typeof BOOK_BUILTIN_FONTS)[number];

/** One row of the unified font registry (built-in + uploaded). */
export interface BookFontEntry {
  id: string;
  name: string;
  family: string;
  postscriptName: string;
  format: BookFontFormat;
  usage: BookFontUsage;
  /** Fallback family class used when the font itself is unavailable. */
  kind: BookThemeFont;
  source: BookFontSource;
  glyphCount: number;
  /** Share of COMMON_CJK_SAMPLE covered by the file, 0…1. */
  cjkCoverage: number;
  sizeBytes: number;
  sha256: string;
  installedAt: string;
  enabled: boolean;
  hasLicenseFile: boolean;
  licenseConfirmedAt?: string;
  licenseConfirmedBy?: string;
  /** `@font-face` family name injected for the web reader. */
  webFamily: string;
  /** CSS stack frozen into published snapshots. */
  stack: string;
  /** URL of the subsetting route; absent when the font cannot be served. */
  fileUrl: string;
  /** True when fontconfig can resolve the family in this process right now. */
  pdfReady: boolean;
  /** True when the container must restart before PDF/cover export sees it. */
  pdfRequiresRestart: boolean;
}

/** Payload the browser gets from `/api/fonts`. */
export type BookFontOption = Pick<
  BookFontEntry,
  | "id" | "name" | "family" | "format" | "usage" | "kind" | "source"
  | "glyphCount" | "cjkCoverage" | "sizeBytes" | "stack" | "webFamily" | "fileUrl"
>;

/** One recorded upload/disable/delete, shown in the admin font tab. */
export interface FontAuditRecord {
  id: number;
  fontId: string;
  action: string;
  actor: string;
  detail: string;
  createdAt: string;
}

/** Whether the running renderer can already see the uploaded font files. */
export interface FontExportStatus {
  confPath: string;
  configured: boolean;
  requiresRestartForUploads: boolean;
  pendingPdfFonts: Array<{ id: string; name: string }>;
}

/** Detects the container format from magic bytes; the extension is ignored. */
export function detectFontFormat(head: Uint8Array): BookFontFormat | null {
  if (head.length >= 4) {
    if (head[0] === 0x77 && head[1] === 0x4f && head[2] === 0x46 && head[3] === 0x32) return "woff2";
    if (head[0] === 0x4f && head[1] === 0x54 && head[2] === 0x54 && head[3] === 0x4f) return "otf";
    if (head[0] === 0x00 && head[1] === 0x01 && head[2] === 0x00 && head[3] === 0x00) return "ttf";
    if (head[0] === 0x74 && head[1] === 0x72 && head[2] === 0x75 && head[3] === 0x65) return "ttf";
  }
  return null;
}

/** Human-readable reason for a rejected container; keeps error copy in one place. */
export function describeRejectedFont(head: Uint8Array) {
  if (head.length >= 4 && head[0] === 0x77 && head[1] === 0x4f && head[2] === 0x46 && head[3] === 0x46) {
    return "不支持 WOFF1，请上传 TTF、OTF 或 WOFF2。";
  }
  if (head.length >= 4 && head[0] === 0x74 && head[1] === 0x74 && head[2] === 0x63 && head[3] === 0x66) {
    return "不支持字体集合（.ttc），请先拆成单个 TTF/OTF。";
  }
  return "文件不是有效的 TTF、OTF 或 WOFF2 字体（按文件头判断，与扩展名无关）。";
}

/**
 * The `@font-face` family injected in the browser. Stable per font id so a
 * frozen snapshot keeps working after the admin edits unrelated fonts.
 */
export function bookFontWebFamily(id: string) {
  return `SBFont_${id.replace(/[^A-Za-z0-9_-]/g, "_")}`;
}

/**
 * CSS stack: the injected family first, then the real family (a locally
 * installed copy renders even before the subset loads), then the legacy stack
 * so a missing or disabled font falls back inside the browser.
 */
export function bookFontStack(id: string, family: string, kind: BookThemeFont) {
  return `"${bookFontWebFamily(id)}", "${family.replace(/"/g, "")}", ${BOOK_FONT_STACKS[kind]}`;
}

/**
 * Sample copy every style panel renders. It is always part of the globally
 * injected subset, so the admin layout preview and the draft cover panel look
 * the same on a machine without any of these fonts installed.
 */
export const BOOK_FONT_PREVIEW_TEXT =
  "小满蹲在门口，系好了鞋带。故事在这里安静地收尾。封面标题一段故事简介家庭自制绘本我的书房";

/**
 * Characters covered by the root-layout @font-face rules: the 400 most frequent
 * Chinese characters plus the preview copy. Deduplicated and URL-encoded this
 * stays well below the 8 KB request line most reverse proxies accept, and the
 * browser only downloads a face when some text actually uses that family.
 */
export const BOOK_FONT_GLOBAL_WEB_TEXT =
  `${[...COMMON_CJK_SAMPLE].slice(0, 400).join("")}${BOOK_FONT_PREVIEW_TEXT}`;

/** One `@font-face` rule; the URL carries the characters the subset must keep. */
export function bookFontFaceRule(fontId: string, text: string) {
  const characters = [...new Set(text)].join("").slice(0, 600);
  const url = `/api/fonts/${encodeURIComponent(fontId)}?text=${encodeURIComponent(characters)}`;
  return `@font-face{font-family:"${bookFontWebFamily(fontId)}";src:url("${url}");font-style:normal;font-weight:100 900;font-display:swap;}`;
}

/** Rules for every available font, rendered once by the root layout. */
export function bookFontFacesCss(fonts: ReadonlyArray<{ id: string }>, text: string) {
  return fonts.map((font) => bookFontFaceRule(font.id, text)).join("");
}

/** Resolves the stack for a picker selection without a server round trip. */
export function bookFontStackFromOptions(
  fontId: string | undefined,
  fonts: ReadonlyArray<{ id: string; stack: string }>,
  fallback: string,
) {
  if (!fontId) return fallback;
  return fonts.find((font) => font.id === fontId)?.stack ?? fallback;
}

/**
 * Fills the page stack and every element stack from the picker's registry, so
 * a font picked in the editor previews immediately without saving first.
 */
export function resolvePageFontStacks<T extends BookPageSnapshot>(
  page: T,
  fonts: ReadonlyArray<{ id: string; stack: string }>,
): T {
  const next: T = page.fontId && !page.fontStack
    ? { ...page, fontStack: bookFontStackFromOptions(page.fontId, fonts, BOOK_FONT_STACKS[page.font]) }
    : { ...page };
  if (!next.elements) return next;
  let changed = false;
  const elements = { ...next.elements };
  for (const id of Object.keys(elements) as BookPageElementId[]) {
    const element = elements[id];
    if (!element.fontId || element.fontStack) continue;
    elements[id] = {
      ...element,
      fontStack: bookFontStackFromOptions(element.fontId, fonts, BOOK_FONT_STACKS[element.font]),
    };
    changed = true;
  }
  if (changed) next.elements = elements;
  return next;
}

export function formatFontSize(bytes: number) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function formatCjkCoverage(ratio: number) {
  return `${Math.round(ratio * 100)}%`;
}
