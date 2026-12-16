import "server-only";

import { createWorkspaceId } from "@/lib/content-id";
import { getDatabase, nowIso, withTransaction } from "@/lib/db/sqlite";
import {
  BOOK_ELEMENT_POSITION_MAX,
  BOOK_ELEMENT_POSITION_MIN,
  BOOK_ELEMENT_TEXT_LIMITS,
  BOOK_FONT_SIZE_LIMITS,
  BOOK_LAYOUT_PRESET_SEEDS,
  DEFAULT_BOOK_FONT_SIZES,
  DEFAULT_BOOK_LABEL,
  DEFAULT_BOOK_THEME_ID,
  bookElementSizeLimits,
  bookStyleTokens,
  isBookFontId,
  isBookPageElementId,
  isBookThemeFont,
  isValidBookColor,
  normalizeBookElementOverrides,
  normalizeBookFontSizes,
  normalizeBookPageElementDefaults,
  resolveBookPageSnapshot,
  type BookElementOverrides,
  type BookFontSizes,
  type BookLabel,
  type BookLayoutPreset,
  type BookLayoutSnapshot,
  type BookPageElementDefaults,
  type BookPageSnapshot,
  type BookStyleTokens,
} from "@/lib/book-layout";
import { bookFontStackForId, listBookFontOptions, resolveBookFont } from "@/lib/fonts/font-registry";
import {
  DEFAULT_STYLE_PRESET_ID,
  STYLE_PRESET_SEEDS,
  type StylePreset,
} from "@/lib/illustration-style-spines";

const LABEL_TEXT_KEY = "BOOK_LABEL_TEXT";
const LABEL_NOTE_KEY = "BOOK_LABEL_NOTE";
/** Admin defaults for the six independently styled cover/back elements. */
const PAGE_ELEMENTS_KEY = "BOOK_PAGE_ELEMENTS";
const MAX_NAME_LENGTH = 40;
const MAX_PROMPT_LENGTH = 10_000;
const MAX_LABEL_LENGTH = 40;

/** Named so adminErrorResponse maps it to a 400 with the readable message. */
export class StylePresetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UserInputError";
  }
}

function database() {
  // Unit tests without an isolated database must not create/read a developer DB.
  if (process.env.NODE_ENV === "test" && !process.env.STORYBLOOM_DB_PATH) return null;
  try {
    return getDatabase();
  } catch {
    return null;
  }
}

type StyleRow = {
  id: string;
  name: string;
  spine: string;
  style_lock: string;
  palette: string;
  sort: number;
  is_builtin: number;
  is_default: number;
};

type LayoutRow = {
  id: string;
  name: string;
  paper: string;
  ink: string;
  accent: string;
  font: string;
  sizes: string;
  sort: number;
  is_builtin: number;
  is_default: number;
  font_id?: string | null;
};

function styleFromRow(row: StyleRow): StylePreset {
  return {
    id: row.id,
    name: row.name,
    spine: row.spine,
    styleLock: row.style_lock,
    palette: row.palette,
    sort: row.sort,
    isBuiltin: Boolean(row.is_builtin),
    isDefault: Boolean(row.is_default),
  };
}

function seedStylePresets(): StylePreset[] {
  return STYLE_PRESET_SEEDS.map((preset, index) => ({
    ...preset,
    sort: index,
    isBuiltin: true,
    isDefault: preset.id === DEFAULT_STYLE_PRESET_ID,
  }));
}

function seedLayoutPresets(): BookLayoutPreset[] {
  return BOOK_LAYOUT_PRESET_SEEDS.map((preset, index) => ({
    ...preset,
    sizes: { ...preset.sizes },
    sort: index,
    isBuiltin: true,
    isDefault: preset.id === DEFAULT_BOOK_THEME_ID,
  }));
}

function layoutFromRow(row: LayoutRow): BookLayoutPreset {
  let sizes: BookFontSizes = { ...DEFAULT_BOOK_FONT_SIZES };
  try {
    sizes = normalizeBookFontSizes(JSON.parse(row.sizes)) ?? sizes;
  } catch {
    // Corrupted preset JSON falls back to the built-in sizes.
  }
  const font = isBookThemeFont(row.font) ? row.font : "serif";
  const fontId = isBookFontId(row.font_id) ? row.font_id : undefined;
  return {
    id: row.id,
    name: row.name,
    paper: row.paper,
    ink: row.ink,
    accent: row.accent,
    font,
    ...(fontId ? { fontId, fontStack: bookFontStackForId(fontId, font) } : {}),
    sizes,
    sort: row.sort,
    isBuiltin: Boolean(row.is_builtin),
    isDefault: Boolean(row.is_default),
  };
}

export function listStylePresets(): StylePreset[] {
  const db = database();
  if (!db) return seedStylePresets();
  const rows = db.prepare("SELECT * FROM style_presets ORDER BY sort, id").all() as StyleRow[];
  return rows.length ? rows.map(styleFromRow) : seedStylePresets();
}

export function listLayoutPresets(): BookLayoutPreset[] {
  const db = database();
  if (!db) return seedLayoutPresets();
  const rows = db.prepare("SELECT * FROM layout_presets ORDER BY sort, id").all() as LayoutRow[];
  return rows.length ? rows.map(layoutFromRow) : seedLayoutPresets();
}

/** Resolves a preset id; unknown or deleted ids fall back to the default preset. */
export function resolveStylePreset(value: unknown): StylePreset {
  const presets = listStylePresets();
  return presets.find((preset) => preset.id === value)
    ?? presets.find((preset) => preset.isDefault)
    ?? presets[0]
    ?? seedStylePresets()[0];
}

export function resolveStylePresetId(value: unknown): string {
  return resolveStylePreset(value).id;
}

export function hasStylePreset(value: unknown): boolean {
  return typeof value === "string" && listStylePresets().some((preset) => preset.id === value);
}

export function resolveBookLayoutPreset(value: unknown): BookLayoutPreset {
  const presets = listLayoutPresets();
  return presets.find((preset) => preset.id === value)
    ?? presets.find((preset) => preset.isDefault)
    ?? presets[0]
    ?? seedLayoutPresets()[0];
}

export function resolveBookLayoutPresetId(value: unknown): string {
  return resolveBookLayoutPreset(value).id;
}

export function hasBookLayoutPreset(value: unknown): boolean {
  return typeof value === "string" && listLayoutPresets().some((preset) => preset.id === value);
}

export function resolvedBookStyleTokens(value: unknown): BookStyleTokens {
  return bookStyleTokens(resolveBookLayoutPreset(value));
}

export function getBookLabel(): BookLabel {
  const db = database();
  if (!db) return { ...DEFAULT_BOOK_LABEL };
  const rows = db
    .prepare("SELECT key, value FROM app_settings WHERE key IN (?, ?)")
    .all(LABEL_TEXT_KEY, LABEL_NOTE_KEY) as Array<{ key: string; value: string }>;
  const values = new Map(rows.map((row) => [row.key, row.value]));
  return {
    text: values.has(LABEL_TEXT_KEY) ? values.get(LABEL_TEXT_KEY)! : DEFAULT_BOOK_LABEL.text,
    note: values.has(LABEL_NOTE_KEY) ? values.get(LABEL_NOTE_KEY)! : DEFAULT_BOOK_LABEL.note,
  };
}

export function saveBookLabel(input: { text?: unknown; note?: unknown }): BookLabel {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new StylePresetError("标签内容无效。");
  }
  const next = { ...getBookLabel() };
  for (const [key, label] of [["text", "封面主标签"], ["note", "封底副标签"]] as const) {
    const value = input[key];
    if (value === undefined) continue;
    if (typeof value !== "string") throw new StylePresetError(`${label}无效。`);
    const trimmed = value.trim();
    if (trimmed.length > MAX_LABEL_LENGTH) throw new StylePresetError(`${label}不能超过 ${MAX_LABEL_LENGTH} 字。`);
    next[key] = trimmed;
  }
  const db = database();
  if (!db) throw new StylePresetError("数据库不可用。");
  const now = nowIso();
  const upsert = db.prepare(
    `INSERT INTO app_settings (key, value, is_secret, updated_at) VALUES (?, ?, 0, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, is_secret = 0, updated_at = excluded.updated_at`,
  );
  withTransaction(() => {
    upsert.run(LABEL_TEXT_KEY, next.text, now);
    upsert.run(LABEL_NOTE_KEY, next.note, now);
  });
  return next;
}

/** The concrete layout tokens plus current label, used when publishing a book. */
export function buildBookLayoutSnapshot(themeId: unknown): BookLayoutSnapshot {
  const preset = resolveBookLayoutPreset(themeId);
  const tokens = bookStyleTokens(preset);
  const label = getBookLabel();
  const defaults = getBookPageElementDefaults();
  const base: BookPageSnapshot = { ...tokens, label };
  return {
    ...tokens,
    label,
    // Each page freezes the admin defaults for its own elements; the draft then
    // layers its overrides on top when publishing.
    cover: resolveBookPageSnapshot(base, undefined, defaults.cover),
    back: resolveBookPageSnapshot(base, undefined, defaults.back),
  };
}

/** Admin defaults for the cover/back elements; every draft falls back to these. */
export function getBookPageElementDefaults(): BookPageElementDefaults {
  const db = database();
  if (!db) return { cover: {}, back: {} };
  const row = db
    .prepare("SELECT value FROM app_settings WHERE key = ?")
    .get(PAGE_ELEMENTS_KEY) as { value: string } | undefined;
  if (!row) return { cover: {}, back: {} };
  try {
    return normalizeBookPageElementDefaults(JSON.parse(row.value));
  } catch {
    return { cover: {}, back: {} };
  }
}

function elementLabel(kind: "cover" | "back") {
  return kind === "cover" ? "封面" : "封底";
}

/** Strict validation so a bad slider value never reaches the database. */
function validateElementOverrides(kind: "cover" | "back", value: unknown): BookElementOverrides {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new StylePresetError(`${elementLabel(kind)}文字样式无效。`);
  }
  for (const [id, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!isBookPageElementId(id)) throw new StylePresetError(`${elementLabel(kind)}文字样式包含未知元素。`);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new StylePresetError(`${elementLabel(kind)}文字样式无效。`);
    }
    const item = raw as Record<string, unknown>;
    if (item.text !== undefined &&
      (typeof item.text !== "string" || item.text.length > BOOK_ELEMENT_TEXT_LIMITS[id])) {
      throw new StylePresetError(`${elementLabel(kind)}文字不能超过 ${BOOK_ELEMENT_TEXT_LIMITS[id]} 字。`);
    }
    const limits = bookElementSizeLimits(id);
    if (item.size !== undefined &&
      (typeof item.size !== "number" || !Number.isFinite(item.size) ||
        item.size < limits.min || item.size > limits.max)) {
      throw new StylePresetError(`${elementLabel(kind)}字号无效（允许 ${limits.min}-${limits.max}pt）。`);
    }
    if (item.color !== undefined && !isValidBookColor(item.color)) {
      throw new StylePresetError(`${elementLabel(kind)}颜色必须是 #rgb 或 #rrggbb。`);
    }
    for (const position of ["x", "y"] as const) {
      if (item[position] !== undefined &&
        (typeof item[position] !== "number" || !Number.isFinite(item[position]) ||
          item[position] < BOOK_ELEMENT_POSITION_MIN || item[position] > BOOK_ELEMENT_POSITION_MAX)) {
        throw new StylePresetError(`${elementLabel(kind)}位置必须是 ${BOOK_ELEMENT_POSITION_MIN}-${BOOK_ELEMENT_POSITION_MAX} 的百分比。`);
      }
    }
    if (item.font !== undefined && !isBookThemeFont(item.font)) {
      throw new StylePresetError(`${elementLabel(kind)}字体无效。`);
    }
    if (item.fontId !== undefined && item.fontId !== "" && !isBookFontId(item.fontId)) {
      throw new StylePresetError(`${elementLabel(kind)}字体标识无效。`);
    }
  }
  return normalizeBookElementOverrides(value) ?? {};
}

export function saveBookPageElementDefaults(input: unknown): BookPageElementDefaults {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new StylePresetError("文字样式无效。");
  }
  const raw = input as Record<string, unknown>;
  const current = getBookPageElementDefaults();
  const next: BookPageElementDefaults = {
    cover: raw.cover === undefined ? current.cover : validateElementOverrides("cover", raw.cover),
    back: raw.back === undefined ? current.back : validateElementOverrides("back", raw.back),
  };
  const db = database();
  if (!db) throw new StylePresetError("数据库不可用。");
  db.prepare(
    `INSERT INTO app_settings (key, value, is_secret, updated_at) VALUES (?, ?, 0, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, is_secret = 0, updated_at = excluded.updated_at`,
  ).run(PAGE_ELEMENTS_KEY, JSON.stringify(next), nowIso());
  return next;
}

export function listBookStyleOptions() {
  return {
    styles: listStylePresets().map((preset) => ({ id: preset.id, name: preset.name })),
    layouts: listLayoutPresets().map((preset) => ({
      id: preset.id,
      name: preset.name,
      tokens: bookStyleTokens(preset),
    })),
    // One registry for the admin layout editor and the draft cover/back editor.
    fonts: listBookFontOptions(),
  };
}

function requiredText(value: unknown, label: string, maxLength: number) {
  if (typeof value !== "string") throw new StylePresetError(`${label}无效。`);
  const trimmed = value.trim();
  if (!trimmed) throw new StylePresetError(`${label}不能为空。`);
  if (trimmed.length > maxLength) throw new StylePresetError(`${label}不能超过 ${maxLength} 字。`);
  return trimmed;
}

function styleInput(input: Record<string, unknown>) {
  return {
    name: requiredText(input.name, "名称", MAX_NAME_LENGTH),
    spine: requiredText(input.spine, "画风提示词", MAX_PROMPT_LENGTH),
    styleLock: requiredText(input.styleLock, "造型锁定提示词", MAX_PROMPT_LENGTH),
    palette: requiredText(input.palette, "调色锁定提示词", MAX_PROMPT_LENGTH),
  };
}

function layoutInput(input: Record<string, unknown>) {
  const name = requiredText(input.name, "名称", MAX_NAME_LENGTH);
  if (!isValidBookColor(input.paper) || !isValidBookColor(input.ink) || !isValidBookColor(input.accent)) {
    throw new StylePresetError("颜色必须是 #rgb 或 #rrggbb。");
  }
  if (!isBookThemeFont(input.font)) throw new StylePresetError("字体只能是 serif 或 sans。");
  // The registry font is optional: presets may keep the legacy serif/sans stack.
  const rawFontId = input.fontId;
  const fontId = rawFontId === undefined || rawFontId === null || rawFontId === ""
    ? undefined
    : rawFontId;
  if (fontId !== undefined && !isBookFontId(fontId)) throw new StylePresetError("字体标识无效。");
  if (fontId && !resolveBookFont(fontId)) throw new StylePresetError("所选字体不存在或已被删除。");
  const sizes = normalizeBookFontSizes(input.sizes);
  if (!sizes) {
    const ranges = Object.entries(BOOK_FONT_SIZE_LIMITS)
      .map(([key, limits]) => `${key} ${limits.min}-${limits.max}`)
      .join("、");
    throw new StylePresetError(`字号无效（允许范围：${ranges}）。`);
  }
  return { name, paper: input.paper, ink: input.ink, accent: input.accent, font: input.font, fontId, sizes };
}

function requireDatabase() {
  const db = database();
  if (!db) throw new StylePresetError("数据库不可用。");
  return db;
}

function lookupStyleRow(db: ReturnType<typeof requireDatabase>, id: string) {
  return db.prepare("SELECT * FROM style_presets WHERE id = ?").get(id) as StyleRow | undefined;
}

function lookupLayoutRow(db: ReturnType<typeof requireDatabase>, id: string) {
  return db.prepare("SELECT * FROM layout_presets WHERE id = ?").get(id) as LayoutRow | undefined;
}

function requireId(input: Record<string, unknown>) {
  if (typeof input.id !== "string" || !input.id.trim()) throw new StylePresetError("缺少预设标识。");
  return input.id;
}

export function createStylePreset(input: unknown): StylePreset {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new StylePresetError("请求格式不正确。");
  const data = styleInput(input as Record<string, unknown>);
  const db = requireDatabase();
  return withTransaction(() => {
    const nextSort = (db.prepare("SELECT COALESCE(MAX(sort), 0) + 1 AS sort FROM style_presets").get() as { sort: number }).sort;
    const id = createWorkspaceId("style");
    db.prepare(
      `INSERT INTO style_presets (id, name, spine, style_lock, palette, sort, is_builtin, is_default, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?)`,
    ).run(id, data.name, data.spine, data.styleLock, data.palette, nextSort, nowIso());
    return styleFromRow(lookupStyleRow(db, id)!);
  });
}

export function updateStylePreset(input: unknown): StylePreset {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new StylePresetError("请求格式不正确。");
  const body = input as Record<string, unknown>;
  const id = requireId(body);
  const data = styleInput(body);
  const db = requireDatabase();
  return withTransaction(() => {
    if (!lookupStyleRow(db, id)) throw new StylePresetError("预设不存在。");
    db.prepare("UPDATE style_presets SET name = ?, spine = ?, style_lock = ?, palette = ?, updated_at = ? WHERE id = ?")
      .run(data.name, data.spine, data.styleLock, data.palette, nowIso(), id);
    return styleFromRow(lookupStyleRow(db, id)!);
  });
}

export function resetStylePreset(id: unknown): StylePreset {
  const presetId = typeof id === "string" ? id : "";
  const seed = STYLE_PRESET_SEEDS.find((preset) => preset.id === presetId);
  if (!seed) throw new StylePresetError("只有内置预设可以恢复默认。");
  const db = requireDatabase();
  return withTransaction(() => {
    const row = lookupStyleRow(db, presetId);
    if (!row || !row.is_builtin) throw new StylePresetError("只有内置预设可以恢复默认。");
    db.prepare("UPDATE style_presets SET name = ?, spine = ?, style_lock = ?, palette = ?, updated_at = ? WHERE id = ?")
      .run(seed.name, seed.spine, seed.styleLock, seed.palette, nowIso(), presetId);
    return styleFromRow(lookupStyleRow(db, presetId)!);
  });
}

export function deleteStylePreset(id: unknown) {
  const presetId = typeof id === "string" ? id : "";
  const db = requireDatabase();
  return withTransaction(() => {
    const row = lookupStyleRow(db, presetId);
    if (!row) throw new StylePresetError("预设不存在。");
    if (row.is_default) throw new StylePresetError("默认预设不能删除。");
    const count = (db.prepare("SELECT COUNT(*) FROM style_presets").pluck().get() as number);
    if (count <= 1) throw new StylePresetError("至少保留一个预设。");
    db.prepare("DELETE FROM style_presets WHERE id = ?").run(presetId);
  });
}

export function createLayoutPreset(input: unknown): BookLayoutPreset {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new StylePresetError("请求格式不正确。");
  const data = layoutInput(input as Record<string, unknown>);
  const db = requireDatabase();
  return withTransaction(() => {
    const nextSort = (db.prepare("SELECT COALESCE(MAX(sort), 0) + 1 AS sort FROM layout_presets").get() as { sort: number }).sort;
    const id = createWorkspaceId("layout");
    db.prepare(
      `INSERT INTO layout_presets (id, name, paper, ink, accent, font, font_id, sizes, sort, is_builtin, is_default, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)`,
    ).run(id, data.name, data.paper, data.ink, data.accent, data.font, data.fontId ?? null, JSON.stringify(data.sizes), nextSort, nowIso());
    return layoutFromRow(lookupLayoutRow(db, id)!);
  });
}

export function updateLayoutPreset(input: unknown): BookLayoutPreset {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new StylePresetError("请求格式不正确。");
  const body = input as Record<string, unknown>;
  const id = requireId(body);
  const data = layoutInput(body);
  const db = requireDatabase();
  return withTransaction(() => {
    if (!lookupLayoutRow(db, id)) throw new StylePresetError("预设不存在。");
    db.prepare(
      "UPDATE layout_presets SET name = ?, paper = ?, ink = ?, accent = ?, font = ?, font_id = ?, sizes = ?, updated_at = ? WHERE id = ?",
    ).run(data.name, data.paper, data.ink, data.accent, data.font, data.fontId ?? null, JSON.stringify(data.sizes), nowIso(), id);
    return layoutFromRow(lookupLayoutRow(db, id)!);
  });
}

export function resetLayoutPreset(id: unknown): BookLayoutPreset {
  const presetId = typeof id === "string" ? id : "";
  const seed = BOOK_LAYOUT_PRESET_SEEDS.find((preset) => preset.id === presetId);
  if (!seed) throw new StylePresetError("只有内置预设可以恢复默认。");
  const db = requireDatabase();
  return withTransaction(() => {
    const row = lookupLayoutRow(db, presetId);
    if (!row || !row.is_builtin) throw new StylePresetError("只有内置预设可以恢复默认。");
    db.prepare(
      "UPDATE layout_presets SET name = ?, paper = ?, ink = ?, accent = ?, font = ?, font_id = ?, sizes = ?, updated_at = ? WHERE id = ?",
    ).run(seed.name, seed.paper, seed.ink, seed.accent, seed.font, null, JSON.stringify(seed.sizes), nowIso(), presetId);
    return layoutFromRow(lookupLayoutRow(db, presetId)!);
  });
}

export function deleteLayoutPreset(id: unknown) {
  const presetId = typeof id === "string" ? id : "";
  const db = requireDatabase();
  return withTransaction(() => {
    const row = lookupLayoutRow(db, presetId);
    if (!row) throw new StylePresetError("预设不存在。");
    if (row.is_default) throw new StylePresetError("默认预设不能删除。");
    const count = (db.prepare("SELECT COUNT(*) FROM layout_presets").pluck().get() as number);
    if (count <= 1) throw new StylePresetError("至少保留一个预设。");
    db.prepare("DELETE FROM layout_presets WHERE id = ?").run(presetId);
  });
}
