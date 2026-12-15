import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { expect, it, vi } from "vitest";
import { closeDatabase, getDatabase } from "@/lib/db/sqlite";
import { SCHEMA_VERSION } from "@/lib/db/schema";

it("upgrades a v5 snapshot without replacing books and reopens idempotently", () => {
  const root = mkdtempSync(join(tmpdir(), "storybloom-schema-"));
  const filename = join(root, "test.sqlite");
  vi.stubEnv("STORYBLOOM_DB_PATH", filename);
  try {
    const legacy = new Database(filename);
    legacy.exec(`CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO meta VALUES ('schema_version', '5');
      CREATE TABLE books(id TEXT PRIMARY KEY, user_id TEXT NOT NULL, title TEXT NOT NULL,
        style TEXT NOT NULL, page_count INTEGER NOT NULL, pages_snapshot TEXT NOT NULL,
        characters_snapshot TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      INSERT INTO books VALUES ('b','u','旧绘本','cartoon',1,'[]','[]','t','t');`);
    legacy.close();
    const schema = () => getDatabase().prepare("SELECT name, sql FROM sqlite_master ORDER BY name").all();
    const first = schema();
    for (const name of ["inspirations", "inspiration_photos", "story_texts", "drafts", "draft_pages", "draft_revisions", "drafts_story", "inspirations_date", "drafts_updated", "story_texts_updated"]) {
      expect(first).toContainEqual(expect.objectContaining({ name }));
    }
    closeDatabase();
    expect(schema()).toEqual(first);
    expect(getDatabase().prepare("SELECT value FROM meta WHERE key='schema_version'").pluck().get()).toBe(String(SCHEMA_VERSION));
    expect(getDatabase().prepare("SELECT title,draft_id,published_at,theme,summary,isbn FROM books").get()).toEqual({ title: "旧绘本", draft_id: null, published_at: null, theme: "default", summary: "", isbn: "" });
    expect(getDatabase().pragma("foreign_key_check")).toEqual([]);
  } finally {
    closeDatabase();
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  }
});
