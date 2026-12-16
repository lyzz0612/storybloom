/**
 * Geometry and style tokens shared by every picture-book page renderer:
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
} as const;

export const BOOK_SUMMARY_MAX_LENGTH = 200;
export const BOOK_ISBN_MAX_LENGTH = 64;
export const BOOK_FONT_ID_MAX_LENGTH = 80;
export const BOOK_FONT_STACK_MAX_LENGTH = 600;

export type BookThemeFont = "serif" | "sans";
/** Preset id. Presets live in the database; arbitrary ids are allowed. */
export type BookThemeId = string;

export interface BookFontSizes {
  body: number;
  coverTitle: number;
  coverSummary: number;
  backText: number;
  brand: number;
}

/** Concrete page style tokens; the same shape is stored in a book snapshot. */
export interface BookStyleTokens {
  paper: string;
  ink: string;
  accent: string;
  /** Legacy literal kept for the Flutter reader and for old snapshots. */
  font: BookThemeFont;
  /** Registry font selected in the admin layout preset / draft cover editor. */
  fontId?: string;
  /** CSS font stack resolved from `fontId` and frozen with the snapshot. */
  fontStack?: string;
  sizes: BookFontSizes;
}

/** Cover / back-cover label text. An empty string means "render nothing". */
export interface BookLabel {
  text: string;
  note: string;
}

/** The concrete style of one page: layout tokens plus the label printed on it. */
export interface BookPageSnapshot extends BookStyleTokens {
  label: BookLabel;
}

/**
 * Per-page overrides saved on a draft. Every field is optional and an absent or
 * empty field falls back to the global admin preset / label, so a draft never
 * ends up with a blank label because only one value was customized.
 */
export interface BookPageStyleOverrides {
  text?: string;
  note?: string;
  paper?: string;
  ink?: string;
  accent?: string;
  font?: BookThemeFont;
  /** Registry font; the server resolves the CSS stack, never the client. */
  fontId?: string;
  sizes?: Partial<BookFontSizes>;
}

export interface BookLayoutSnapshot extends BookPageSnapshot {
  /** Resolved cover-page style; absent on snapshots stored before this existed. */
  cover?: BookPageSnapshot;
  /** Resolved back-cover style; absent on snapshots stored before this existed. */
  back?: BookPageSnapshot;
}

export interface BookLayoutPreset extends BookStyleTokens {
  id: string;
  name: string;
  sort?: number;
  isBuiltin?: boolean;
  isDefault?: boolean;
}

export const DEFAULT_BOOK_THEME_ID = "default";

export const DEFAULT_BOOK_FONT_SIZES: BookFontSizes = {
  body: 14,
  coverTitle: 34,
  coverSummary: 11,
  backText: 15,
  brand: 10,
};

export const DEFAULT_BOOK_LABEL: BookLabel = {
  text: "StoryBloom",
  note: "家庭自制绘本",
};

export const BOOK_LABEL_MAX_LENGTH = 40;

export const BOOK_FONT_SIZE_LIMITS: Record<keyof BookFontSizes, { min: number; max: number }> = {
  body: { min: 8, max: 24 },
  coverTitle: { min: 16, max: 60 },
  coverSummary: { min: 7, max: 24 },
  backText: { min: 8, max: 24 },
  brand: { min: 6, max: 20 },
};

/** Built-in layout presets; only used to seed the database and as a safe fallback. */
export const BOOK_LAYOUT_PRESET_SEEDS: readonly BookLayoutPreset[] = [
  { id: "default", name: "白纸", paper: "#ffffff", ink: "#3b322c", accent: "#b79b7f", font: "serif", sizes: { ...DEFAULT_BOOK_FONT_SIZES } },
  { id: "warm", name: "暖纸", paper: "#faf7ef", ink: "#3b322c", accent: "#b79b7f", font: "serif", sizes: { ...DEFAULT_BOOK_FONT_SIZES } },
  { id: "night", name: "夜晚蓝", paper: "#eef3fb", ink: "#24324a", accent: "#7b8fb0", font: "sans", sizes: { ...DEFAULT_BOOK_FONT_SIZES } },
];

/** Font stacks for the browser; the PDF export uses the same preferred families. */
export const BOOK_FONT_STACKS: Record<BookThemeFont, string> = {
  serif: 'KaiTi, STKaiti, "Noto Serif CJK SC", "Source Han Serif SC", "Songti SC", SimSun, serif',
  sans: '"PingFang SC", "Noto Sans CJK SC", "Source Han Sans SC", "Microsoft YaHei", sans-serif',
};

export function isValidBookColor(value: unknown): value is string {
  return typeof value === "string" && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(value);
}

export function isBookThemeFont(value: unknown): value is BookThemeFont {
  return value === "serif" || value === "sans";
}

/** Font ids end up in file paths and URLs, so only simple tokens are accepted. */
export function isBookFontId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(value);
}

export function normalizeBookFontId(value: unknown): string | undefined {
  if (!isBookFontId(value)) return undefined;
  return value;
}

export function normalizeBookFontStack(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > BOOK_FONT_STACK_MAX_LENGTH) return undefined;
  return trimmed;
}

export function normalizeBookFontSizes(value: unknown): BookFontSizes | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const sizes = {} as BookFontSizes;
  for (const key of Object.keys(DEFAULT_BOOK_FONT_SIZES) as Array<keyof BookFontSizes>) {
    const size = raw[key];
    const limits = BOOK_FONT_SIZE_LIMITS[key];
    if (typeof size !== "number" || !Number.isFinite(size) || size < limits.min || size > limits.max) {
      return null;
    }
    sizes[key] = size;
  }
  return sizes;
}

export function normalizeBookStyleTokens(value: unknown): BookStyleTokens | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (!isValidBookColor(raw.paper) || !isValidBookColor(raw.ink) || !isValidBookColor(raw.accent)) return null;
  if (!isBookThemeFont(raw.font)) return null;
  const sizes = normalizeBookFontSizes(raw.sizes);
  if (!sizes) return null;
  const fontId = normalizeBookFontId(raw.fontId);
  const fontStack = normalizeBookFontStack(raw.fontStack);
  return {
    paper: raw.paper,
    ink: raw.ink,
    accent: raw.accent,
    font: raw.font,
    ...(fontId ? { fontId } : {}),
    ...(fontStack ? { fontStack } : {}),
    sizes,
  };
}

export function normalizeBookLabel(value: unknown): BookLabel {
  const source = value && typeof value === "object" ? (value as Partial<BookLabel>) : {};
  const pick = (input: unknown, fallback: string) =>
    typeof input === "string" ? input.trim().slice(0, BOOK_LABEL_MAX_LENGTH) : fallback;
  return {
    text: pick(source.text, DEFAULT_BOOK_LABEL.text),
    note: pick(source.note, DEFAULT_BOOK_LABEL.note),
  };
}

export function normalizeBookPageSnapshot(value: unknown): BookPageSnapshot | null {
  const tokens = normalizeBookStyleTokens(value);
  if (!tokens) return null;
  return { ...tokens, label: normalizeBookLabel((value as { label?: unknown }).label) };
}

/**
 * Keeps only the usable override fields; empty text and out-of-range values are
 * dropped so the resolver falls back to the global value instead of rendering
 * nothing. Returns null when nothing is overridden.
 */
export function normalizeBookPageStyleOverrides(value: unknown): BookPageStyleOverrides | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const overrides: BookPageStyleOverrides = {};
  for (const key of ["text", "note"] as const) {
    if (typeof raw[key] !== "string") continue;
    const trimmed = (raw[key] as string).trim().slice(0, BOOK_LABEL_MAX_LENGTH);
    if (trimmed) overrides[key] = trimmed;
  }
  for (const key of ["paper", "ink", "accent"] as const) {
    if (isValidBookColor(raw[key])) overrides[key] = raw[key];
  }
  if (isBookThemeFont(raw.font)) overrides.font = raw.font;
  const fontId = normalizeBookFontId(raw.fontId);
  if (fontId) overrides.fontId = fontId;
  const sizes = normalizePartialBookFontSizes(raw.sizes);
  if (sizes) overrides.sizes = sizes;
  return Object.keys(overrides).length ? overrides : null;
}

/** Only the keys that are present and within their limits; null when none are. */
export function normalizePartialBookFontSizes(value: unknown): Partial<BookFontSizes> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const sizes: Partial<BookFontSizes> = {};
  for (const key of Object.keys(DEFAULT_BOOK_FONT_SIZES) as Array<keyof BookFontSizes>) {
    const size = raw[key];
    const limits = BOOK_FONT_SIZE_LIMITS[key];
    if (typeof size === "number" && Number.isFinite(size) && size >= limits.min && size <= limits.max) {
      sizes[key] = size;
    }
  }
  return Object.keys(sizes).length ? sizes : null;
}

/**
 * Field-level fallback: anything the draft did not customize keeps the global
 * value, so a partial override never leaves the cover or back cover empty.
 */
export function resolveBookPageSnapshot(
  base: BookPageSnapshot,
  value?: unknown,
): BookPageSnapshot {
  const overrides = normalizeBookPageStyleOverrides(value);
  // A different font id invalidates the base stack: the server resolves the new
  // stack afterwards, the browser falls back to the legacy stack meanwhile.
  const fontId = overrides?.fontId ?? base.fontId;
  const keepBaseStack = !overrides?.fontId || overrides.fontId === base.fontId;
  return {
    paper: overrides?.paper ?? base.paper,
    ink: overrides?.ink ?? base.ink,
    accent: overrides?.accent ?? base.accent,
    font: overrides?.font ?? base.font,
    ...(fontId ? { fontId } : {}),
    ...(keepBaseStack && base.fontStack ? { fontStack: base.fontStack } : {}),
    sizes: { ...base.sizes, ...overrides?.sizes },
    label: {
      text: overrides?.text ?? base.label.text,
      note: overrides?.note ?? base.label.note,
    },
  };
}

/** The style a reader/export should use for a cover or back-cover page. */
export function bookPageSnapshot(
  layout: BookLayoutSnapshot,
  kind: "cover" | "back",
): BookPageSnapshot {
  return (kind === "cover" ? layout.cover : layout.back) ?? layout;
}

export function normalizeBookLayoutSnapshot(value: unknown): BookLayoutSnapshot | null {
  const tokens = normalizeBookStyleTokens(value);
  if (!tokens) return null;
  const label = normalizeBookLabel((value as { label?: unknown }).label);
  const cover = normalizeBookPageSnapshot((value as { cover?: unknown }).cover);
  const back = normalizeBookPageSnapshot((value as { back?: unknown }).back);
  return {
    ...tokens,
    label,
    ...(cover ? { cover } : {}),
    ...(back ? { back } : {}),
  };
}

export function defaultBookLayoutPreset(): BookLayoutPreset {
  return BOOK_LAYOUT_PRESET_SEEDS.find((preset) => preset.id === DEFAULT_BOOK_THEME_ID) ?? BOOK_LAYOUT_PRESET_SEEDS[0];
}

export function resolveBookLayoutSeed(value: unknown): BookLayoutPreset {
  return BOOK_LAYOUT_PRESET_SEEDS.find((preset) => preset.id === value) ?? defaultBookLayoutPreset();
}

export function bookStyleTokens(preset: BookLayoutPreset): BookStyleTokens {
  return {
    paper: preset.paper,
    ink: preset.ink,
    accent: preset.accent,
    font: preset.font,
    ...(preset.fontId ? { fontId: preset.fontId } : {}),
    ...(preset.fontStack ? { fontStack: preset.fontStack } : {}),
    sizes: { ...preset.sizes },
  };
}

/** 1cqw is 1% of the A5 page width (148mm); convert a pt size to cqw. */
const PT_PER_CQW = ((BOOK_LAYOUT.pageWidthMm / 25.4) * 72) / 100;

export function bookFontSizeToCqw(pt: number) {
  return `${(pt / PT_PER_CQW).toFixed(3)}cqw`;
}

/** CSS custom properties consumed by PageFrame.module.css. */
export function bookFrameCssVars(tokens: BookStyleTokens): Record<string, string> {
  return {
    "--page-paper": tokens.paper,
    "--page-ink": tokens.ink,
    "--page-accent": tokens.accent,
    "--page-font": tokens.fontStack ?? BOOK_FONT_STACKS[tokens.font],
    "--page-size-body": bookFontSizeToCqw(tokens.sizes.body),
    "--page-size-cover-title": bookFontSizeToCqw(tokens.sizes.coverTitle),
    "--page-size-cover-summary": bookFontSizeToCqw(tokens.sizes.coverSummary),
    "--page-size-back-text": bookFontSizeToCqw(tokens.sizes.backText),
    "--page-size-brand": bookFontSizeToCqw(tokens.sizes.brand),
  };
}

export function normalizeBookSummary(value: unknown) {
  return typeof value === "string" ? value.trim().slice(0, BOOK_SUMMARY_MAX_LENGTH) : "";
}

export function normalizeBookIsbn(value: unknown) {
  return typeof value === "string" ? value.trim().slice(0, BOOK_ISBN_MAX_LENGTH) : "";
}

/**
 * The cover and the back cover print their art across the whole page, so both
 * ask the provider for the same A5 portrait ratio; only inner pages use the
 * shorter image slot.
 */
const FULL_PAGE_IMAGE_RATIO = {
  width: BOOK_LAYOUT.pageWidthMm,
  height: BOOK_LAYOUT.pageHeightMm,
} as const;

/** Width / height targets used when asking an image provider for a page image. */
export const BOOK_IMAGE_RATIOS = {
  inner: { width: BOOK_LAYOUT.imageWidthMm, height: BOOK_LAYOUT.imageHeightMm },
  cover: FULL_PAGE_IMAGE_RATIO,
  back: FULL_PAGE_IMAGE_RATIO,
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
 * The print order of a picture book for PDF export:
 * cover → blank (cover back) → inner pages → blank (back-cover back) → back.
 * The two blank pages are derived here, never stored as pages, and the web
 * reader skips them.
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
