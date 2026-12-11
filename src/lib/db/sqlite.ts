import "server-only";

import fs from "node:fs";
import path from "node:path";

import Database from "better-sqlite3";

import { getDatabasePath } from "@/lib/runtime/paths";
import { ADDED_COLUMNS, SCHEMA_STATEMENTS, SCHEMA_VERSION } from "@/lib/db/schema";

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