/**
 * Geometry and theme tokens shared by every picture-book page renderer:
 * the draft canvas, draft preview, reader and PDF export. Keep this module
 * free of server-only imports so the browser can consume the same values.
 */
export const BOOK_LAYOUT = {
  pageWidthMm: 148,
  pageHeightMm: 210,
  marginMm: 10,
  imageWidthMm: 128,
  imageHeightMm: 150,
  textZoneHeightMm: 40,
  bodyFontSizePt: 14,
  coverTitleFontSizePt: 34,
  coverSummaryFontSizePt: 11,
  backTextFontSizePt: 15,
  brandFontSizePt: 10,
} as const;

export const BOOK_SUMMARY_MAX_LENGTH = 200;
export const BOOK_ISBN_MAX_LENGTH = 64;

export type BookThemeFont = "serif" | "sans";

export type BookThemeId = "default" | "warm" | "night";

export interface BookThemeTokens {
  id: BookThemeId;
  label: string;
  /** Page background. */
  paper: string;
  /** Body text colour. */
  ink: string;
  /** Secondary ink: brand line, rules, placeholder text. */
  accent: string;
  font: BookThemeFont;
}

export const BOOK_THEMES: readonly BookThemeTokens[] = [
  { id: "default", label: "白纸", paper: "#ffffff", ink: "#3b322c", accent: "#b79b7f", font: "serif" },
  { id: "warm", label: "暖纸", paper: "#faf7ef", ink: "#3b322c", accent: "#b79b7f", font: "serif" },
  { id: "night", label: "夜晚蓝", paper: "#eef3fb", ink: "#24324a", accent: "#7b8fb0", font: "sans" },
];

export const DEFAULT_BOOK_THEME_ID: BookThemeId = "default";

export function resolveBookThemeId(value: unknown): BookThemeId {
  return BOOK_THEMES.some((theme) => theme.id === value) ? (value as BookThemeId) : DEFAULT_BOOK_THEME_ID;
}

export function getBookTheme(value: unknown): BookThemeTokens {
  return BOOK_THEMES.find((theme) => theme.id === value) ?? BOOK_THEMES[0];
}

/** Font stacks for the browser; the PDF export uses the same preferred families. */
export const BOOK_FONT_STACKS: Record<BookThemeFont, string> = {
  serif: 'KaiTi, STKaiti, "Noto Serif CJK SC", "Source Han Serif SC", "Songti SC", SimSun, serif',
  sans: '"PingFang SC", "Noto Sans CJK SC", "Source Han Sans SC", "Microsoft YaHei", sans-serif',
};

export function normalizeBookSummary(value: unknown) {
  return typeof value === "string" ? value.trim().slice(0, BOOK_SUMMARY_MAX_LENGTH) : "";
}

export function normalizeBookIsbn(value: unknown) {
  return typeof value === "string" ? value.trim().slice(0, BOOK_ISBN_MAX_LENGTH) : "";
}

/** Width / height targets used when asking an image provider for a page image. */
export const BOOK_IMAGE_RATIOS = {
  inner: { width: BOOK_LAYOUT.imageWidthMm, height: BOOK_LAYOUT.imageHeightMm },
  cover: { width: BOOK_LAYOUT.pageWidthMm, height: BOOK_LAYOUT.pageHeightMm },
  back: { width: 74, height: 74 },
} as const;

function roundTo8(value: number) {
  return Math.max(8, Math.round(value / 8) * 8);
}

/** Requested provider size (~1024 on the short side) for each page kind. */
export function bookImageSize(kind: keyof typeof BOOK_IMAGE_RATIOS): string {
  const ratio = BOOK_IMAGE_RATIOS[kind];
  const scale = 1024 / Math.min(ratio.width, ratio.height);
  return `${roundTo8(ratio.width * scale)}x${roundTo8(ratio.height * scale)}`;
}

export type BookSequenceBlankKey = "blank-after-cover" | "blank-before-back";

export type BookSequenceEntry<T> =
  | { blank: false; page: T }
  | { blank: true; page: null; key: BookSequenceBlankKey };

/**
 * The fixed page order of a whole picture book:
 * cover → blank (cover back) → inner pages → blank (back-cover back) → back.
 * The two blank pages are derived here, never stored as pages.
 */
export function sequenceBookPages<T extends { kind: string }>(pages: T[]): BookSequenceEntry<T>[] {
  const entries: BookSequenceEntry<T>[] = [];
  let insertedBackBlank = false;
  for (const page of pages) {
    if (page.kind === "back" && !insertedBackBlank) {
      entries.push({ blank: true, page: null, key: "blank-before-back" });
      insertedBackBlank = true;
    }
    entries.push({ blank: false, page });
    if (page.kind === "cover") {
      entries.push({ blank: true, page: null, key: "blank-after-cover" });
    }
  }
  return entries;
}
