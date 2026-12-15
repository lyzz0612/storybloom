import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDatabase, getDatabase } from "@/lib/db/sqlite";
import { SCHEMA_VERSION } from "@/lib/db/schema";
import {
  buildBookLayoutSnapshot,
  createLayoutPreset,
  createStylePreset,
  deleteLayoutPreset,
  deleteStylePreset,
  getBookLabel,
  listLayoutPresets,
  listStylePresets,
  resetLayoutPreset,
  resetStylePreset,
  resolveBookLayoutPreset,
  resolveStylePreset,
  saveBookLabel,
  StylePresetError,
  updateLayoutPreset,
  updateStylePreset,
} from "@/lib/book-style-presets";
import { STYLE_PRESET_SEEDS } from "@/lib/illustration-style-spines";
import { BOOK_LAYOUT_PRESET_SEEDS, normalizeBookLayoutSnapshot } from "@/lib/book-layout";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "storybloom-presets-"));
  vi.stubEnv("STORYBLOOM_DATA_DIR", root);
  vi.stubEnv("STORYBLOOM_DB_PATH", path.join(root, "db", "test.sqlite"));
  vi.stubEnv("STORYBLOOM_MEDIA_DIR", path.join(root, "media"));
});

afterEach(async () => {
  closeDatabase();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

describe("style and layout preset seeding", () => {
  it("seeds the built-in presets with exactly one default per kind", () => {
    const db = getDatabase();
    const styles = db.prepare("SELECT id, is_default FROM style_presets ORDER BY sort").all() as Array<{ id: string; is_default: number }>;
    const layouts = db.prepare("SELECT id, is_default FROM layout_presets ORDER BY sort").all() as Array<{ id: string; is_default: number }>;
    expect(styles.map((row) => row.id)).toEqual(["watercolor", "cartoon", "fairytale"]);
    expect(layouts.map((row) => row.id)).toEqual(["default", "warm", "night"]);
    expect(styles.filter((row) => row.is_default)).toHaveLength(1);
    expect(layouts.filter((row) => row.is_default)).toHaveLength(1);
    expect(styles.find((row) => row.is_default)!.id).toBe("watercolor");
    expect(layouts.find((row) => row.is_default)!.id).toBe("default");
  });

  it("backfills layout_style for old books during upgrade and stays idempotent", async () => {
    closeDatabase();
    const filename = process.env.STORYBLOOM_DB_PATH!;
    await mkdir(path.dirname(filename), { recursive: true });
    const legacy = new Database(filename);
    legacy.exec(`CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO meta VALUES ('schema_version', '9');
      CREATE TABLE books(id TEXT PRIMARY KEY, user_id TEXT NOT NULL, title TEXT NOT NULL,
        style TEXT NOT NULL, page_count INTEGER NOT NULL, pages_snapshot TEXT NOT NULL,
        characters_snapshot TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      INSERT INTO books VALUES ('b','u','旧绘本','cartoon',1,'[]','[]','t','t');`);
    legacy.close();

    const db = getDatabase();
    expect(db.prepare("SELECT value FROM meta WHERE key='schema_version'").pluck().get()).toBe(String(SCHEMA_VERSION));
    const row = db.prepare("SELECT layout_style FROM books WHERE id='b'").get() as { layout_style: string };
    const snapshot = normalizeBookLayoutSnapshot(JSON.parse(row.layout_style));
    expect(snapshot).toMatchObject({
      paper: "#ffffff",
      font: "serif",
      sizes: { body: 14, coverTitle: 34, coverSummary: 11, backText: 15, brand: 10 },
      label: { text: "StoryBloom", note: "家庭自制绘本" },
    });
    closeDatabase();

    const reopened = getDatabase();
    const after = reopened.prepare("SELECT layout_style FROM books WHERE id='b'").pluck().get();
    expect(after).toBe(row.layout_style);
  });
});

describe("preset CRUD and validation", () => {
  it("creates, updates, and deletes style presets", () => {
    const created = createStylePreset({ name: " 新画风 ", spine: " spine ", styleLock: " lock ", palette: " palette " });
    expect(created).toMatchObject({
      name: "新画风", spine: "spine", styleLock: "lock", palette: "palette",
      isBuiltin: false, isDefault: false,
    });
    expect(listStylePresets().map((preset) => preset.id)).toContain(created.id);
    const updated = updateStylePreset({ id: created.id, name: "改名", spine: "s2", styleLock: "l2", palette: "p2" });
    expect(updated).toMatchObject({ id: created.id, name: "改名", spine: "s2", styleLock: "l2", palette: "p2" });
    deleteStylePreset(created.id);
    expect(listStylePresets().map((preset) => preset.id)).not.toContain(created.id);
  });

  it("creates, updates, and deletes layout presets", () => {
    const tokens = {
      paper: "#112233", ink: "#223344", accent: "#334455", font: "sans",
      sizes: { body: 13, coverTitle: 30, coverSummary: 10, backText: 14, brand: 9 },
    };
    const created = createLayoutPreset({ name: "深色", ...tokens });
    expect(created).toMatchObject({ name: "深色", ...tokens, isBuiltin: false, isDefault: false });
    const updated = updateLayoutPreset({ id: created.id, name: "深色2", ...tokens, font: "serif" });
    expect(updated).toMatchObject({ id: created.id, name: "深色2", font: "serif" });
    deleteLayoutPreset(created.id);
    expect(listLayoutPresets().map((preset) => preset.id)).not.toContain(created.id);
  });

  it("rejects invalid input and leaves the preset unchanged", () => {
    expect(() => createLayoutPreset({
      name: "坏色", paper: "red", ink: "#000000", accent: "#ffffff", font: "serif",
      sizes: { body: 14, coverTitle: 34, coverSummary: 11, backText: 15, brand: 10 },
    })).toThrow(StylePresetError);
    expect(() => createLayoutPreset({
      name: "坏字体", paper: "#000000", ink: "#000000", accent: "#ffffff", font: "mono",
      sizes: { body: 14, coverTitle: 34, coverSummary: 11, backText: 15, brand: 10 },
    })).toThrow(StylePresetError);
    expect(() => createLayoutPreset({
      name: "坏字号", paper: "#000000", ink: "#000000", accent: "#ffffff", font: "serif",
      sizes: { body: 99, coverTitle: 34, coverSummary: 11, backText: 15, brand: 10 },
    })).toThrow(StylePresetError);
    expect(() => updateLayoutPreset({
      id: "warm", name: "暖纸", paper: "nope", ink: "#000000", accent: "#ffffff", font: "serif",
      sizes: { body: 14, coverTitle: 34, coverSummary: 11, backText: 15, brand: 10 },
    })).toThrow(StylePresetError);
    expect(resolveBookLayoutPreset("warm")).toMatchObject({ id: "warm", paper: "#faf7ef" });
    expect(() => createStylePreset({ name: "缺提示词", spine: "", styleLock: "l", palette: "p" })).toThrow(StylePresetError);
  });

  it("protects the default preset and the last preset from deletion", () => {
    expect(() => deleteStylePreset("watercolor")).toThrow(StylePresetError);
    expect(() => deleteLayoutPreset("default")).toThrow(StylePresetError);
    // Even without a default flag, the last row of a kind cannot be deleted.
    const db = getDatabase();
    db.prepare("UPDATE style_presets SET is_default = 0 WHERE id = 'watercolor'").run();
    db.prepare("DELETE FROM style_presets WHERE id != 'watercolor'").run();
    expect(() => deleteStylePreset("watercolor")).toThrow(StylePresetError);
  });

  it("allows deleting a non-default built-in preset and resetting edited built-ins", () => {
    deleteStylePreset("cartoon");
    expect(listStylePresets().map((preset) => preset.id)).not.toContain("cartoon");
    updateLayoutPreset({
      id: "warm", name: "改过的暖纸", paper: "#000000", ink: "#000000", accent: "#000000", font: "sans",
      sizes: { body: 10, coverTitle: 20, coverSummary: 8, backText: 10, brand: 8 },
    });
    const restored = resetLayoutPreset("warm");
    const seed = BOOK_LAYOUT_PRESET_SEEDS.find((preset) => preset.id === "warm")!;
    expect(restored).toMatchObject({
      name: seed.name, paper: seed.paper, ink: seed.ink, accent: seed.accent,
      font: seed.font, sizes: seed.sizes,
    });
    updateStylePreset({
      id: "watercolor", name: "改过", spine: "x", styleLock: "y", palette: "z",
    });
    const styleSeed = STYLE_PRESET_SEEDS.find((preset) => preset.id === "watercolor")!;
    expect(resetStylePreset("watercolor")).toMatchObject({
      name: styleSeed.name, spine: styleSeed.spine, styleLock: styleSeed.styleLock, palette: styleSeed.palette,
    });
    expect(() => resetStylePreset("custom-missing")).toThrow(StylePresetError);
  });

  it("resolves missing or deleted preset ids to the default preset", () => {
    expect(resolveStylePreset("missing").id).toBe("watercolor");
    expect(resolveBookLayoutPreset("missing").id).toBe("default");
    const created = createStylePreset({ name: "临时的", spine: "s", styleLock: "l", palette: "p" });
    deleteStylePreset(created.id);
    expect(resolveStylePreset(created.id).id).toBe("watercolor");
  });
});

describe("book label settings and snapshots", () => {
  it("defaults the label and lets the admin save or clear each field", () => {
    expect(getBookLabel()).toEqual({ text: "StoryBloom", note: "家庭自制绘本" });
    expect(saveBookLabel({ text: " 我的小书房 ", note: "" })).toEqual({ text: "我的小书房", note: "" });
    expect(getBookLabel()).toEqual({ text: "我的小书房", note: "" });
    expect(() => saveBookLabel({ text: "长".repeat(41) })).toThrow(StylePresetError);
    expect(getBookLabel().text).toBe("我的小书房");
  });

  it("builds a concrete snapshot from the current preset and label", () => {
    saveBookLabel({ text: "我的小书房", note: "自制绘本" });
    const snapshot = buildBookLayoutSnapshot("warm");
    expect(snapshot).toMatchObject({
      paper: "#faf7ef", ink: "#3b322c", accent: "#b79b7f", font: "serif",
      sizes: { body: 14, coverTitle: 34, coverSummary: 11, backText: 15, brand: 10 },
      label: { text: "我的小书房", note: "自制绘本" },
    });
    expect(normalizeBookLayoutSnapshot(snapshot)).toEqual(snapshot);
  });
});
