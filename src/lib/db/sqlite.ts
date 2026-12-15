import "server-only";

import fs from "node:fs";
import path from "node:path";

import Database from "better-sqlite3";

import { getDatabasePath } from "@/lib/runtime/paths";
import { ADDED_COLUMNS, SCHEMA_STATEMENTS, SCHEMA_VERSION } from "@/lib/db/schema";
import {
  BOOK_LAYOUT_PRESET_SEEDS,
  DEFAULT_BOOK_FONT_SIZES,
  DEFAULT_BOOK_LABEL,
  isBookThemeFont,
  normalizeBookFontSizes,
  type BookLabel,
  type BookLayoutSnapshot,
} from "@/lib/book-layout";
import {
  DEFAULT_STYLE_PRESET_ID,
  STYLE_PRESET_SEEDS,
} from "@/lib/illustration-style-spines";

/**
 * Single-process SQLite handle.
 *
 * The deployment runs exactly one replica (see docker/boot.cjs), so a module
 * singleton is correct here: there is no second writer to coordinate with, only
 * WAL for read/write overlap inside this process.
 */
let database: Database.Database | null = null;

function applyPragmas(db: Database.Database) {
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = NORMAL");
  db.pragma("busy_timeout = 5000");
  db.pragma("foreign_keys = ON");
}

type LayoutPresetRow = {
  paper: string;
  ink: string;
  accent: string;
  font: string;
  sizes: string;
};

function seedStylePresets(db: Database.Database, now: string) {
  const insert = db.prepare(
    `INSERT OR IGNORE INTO style_presets
      (id, name, spine, style_lock, palette, sort, is_builtin, is_default, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
  );
  STYLE_PRESET_SEEDS.forEach((preset, index) => {
    insert.run(
      preset.id, preset.name, preset.spine, preset.styleLock, preset.palette,
      index, preset.id === DEFAULT_STYLE_PRESET_ID ? 1 : 0, now,
    );
  });
}

function seedLayoutPresets(db: Database.Database, now: string) {
  const insert = db.prepare(
    `INSERT OR IGNORE INTO layout_presets
      (id, name, paper, ink, accent, font, sizes, sort, is_builtin, is_default, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
  );
  BOOK_LAYOUT_PRESET_SEEDS.forEach((preset, index) => {
    insert.run(
      preset.id, preset.name, preset.paper, preset.ink, preset.accent, preset.font,
      JSON.stringify(preset.sizes), index, preset.id === "default" ? 1 : 0, now,
    );
  });
}

function readBookLabel(db: Database.Database): BookLabel {
  const rows = db
    .prepare("SELECT key, value FROM app_settings WHERE key IN ('BOOK_LABEL_TEXT', 'BOOK_LABEL_NOTE')")
    .all() as Array<{ key: string; value: string }>;
  const values = new Map(rows.map((row) => [row.key, row.value]));
  return {
    text: values.has("BOOK_LABEL_TEXT") ? values.get("BOOK_LABEL_TEXT")! : DEFAULT_BOOK_LABEL.text,
    note: values.has("BOOK_LABEL_NOTE") ? values.get("BOOK_LABEL_NOTE")! : DEFAULT_BOOK_LABEL.note,
  };
}

function snapshotFromRow(row: LayoutPresetRow | undefined, label: BookLabel): BookLayoutSnapshot {
  const fallback = BOOK_LAYOUT_PRESET_SEEDS[0];
  if (!row) {
    return {
      paper: fallback.paper,
      ink: fallback.ink,
      accent: fallback.accent,
      font: fallback.font,
      sizes: { ...DEFAULT_BOOK_FONT_SIZES },
      label,
    };
  }
  let sizes = { ...DEFAULT_BOOK_FONT_SIZES };
  try {
    sizes = normalizeBookFontSizes(JSON.parse(row.sizes)) ?? sizes;
  } catch {
    // Corrupted preset JSON falls back to the built-in sizes.
  }
  return {
    paper: row.paper,
    ink: row.ink,
    accent: row.accent,
    font: isBookThemeFont(row.font) ? row.font : "serif",
    sizes,
    label,
  };
}

/** Freeze the concrete page style into books published before snapshots existed. */
function backfillBookLayoutStyles(db: Database.Database) {
  const books = db
    .prepare("SELECT id, theme FROM books WHERE layout_style IS NULL")
    .all() as Array<{ id: string; theme: string | null }>;
  if (!books.length) return;
  const label = readBookLabel(db);
  const selectById = db.prepare(
    "SELECT paper, ink, accent, font, sizes FROM layout_presets WHERE id = ?",
  );
  const selectDefault = db.prepare(
    "SELECT paper, ink, accent, font, sizes FROM layout_presets WHERE is_default = 1 ORDER BY sort, id LIMIT 1",
  );
  const selectAny = db.prepare(
    "SELECT paper, ink, accent, font, sizes FROM layout_presets ORDER BY sort, id LIMIT 1",
  );
  const update = db.prepare("UPDATE books SET layout_style = ? WHERE id = ? AND layout_style IS NULL");
  for (const book of books) {
    const row = (book.theme
      ? selectById.get(book.theme)
      : undefined) as LayoutPresetRow | undefined;
    const fallbackRow = (row
      ?? selectDefault.get()
      ?? selectAny.get()) as LayoutPresetRow | undefined;
    update.run(JSON.stringify(snapshotFromRow(fallbackRow, label)), book.id);
  }
}

function ensureSchema(db: Database.Database) {
  db.exec(
    `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  );
  const current = db
    .prepare("SELECT value FROM meta WHERE key = 'schema_version'")
    .get() as { value?: string } | undefined;

  if (current?.value === String(SCHEMA_VERSION)) return;

  const run = db.transaction(() => {
    for (const statement of SCHEMA_STATEMENTS) {
      db.exec(statement);
    }
    for (const { table, column, definition } of ADDED_COLUMNS) {
      const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
      if (!columns.some((item) => item.name === column)) {
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
      }
    }
    const now = new Date().toISOString();
    seedStylePresets(db, now);
    seedLayoutPresets(db, now);
    backfillBookLayoutStyles(db);
    db.prepare(
      `INSERT INTO meta (key, value) VALUES ('schema_version', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    ).run(String(SCHEMA_VERSION));
  });
  run();
}

export function getDatabase() {
  if (database) return database;

  const databasePath = getDatabasePath();
  fs.mkdirSync(path.dirname(databasePath), { recursive: true, mode: 0o700 });

  const db = new Database(databasePath);
  applyPragmas(db);
  try {
    ensureSchema(db);
  } catch (error) {
    db.close();
    throw new Error(
      `无法初始化数据库 ${databasePath}：${(error as Error).message}`,
    );
  }
  database = db;
  return db;
}

/** Write transaction; uses BEGIN IMMEDIATE so read-modify-write stays atomic. */
export function withTransaction<T>(operation: (db: Database.Database) => T): T {
  const db = getDatabase();
  const run = db.transaction(operation);
  return run(db);
}

export function closeDatabase() {
  if (!database) return;
  database.close();
  database = null;
}

export function nowIso() {
  return new Date().toISOString();
}
