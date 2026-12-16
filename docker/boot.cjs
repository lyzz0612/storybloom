"use strict";

/**
 * Container entry point.
 *
 * Two containers sharing one data directory would corrupt SQLite WAL state and
 * race on media files, so the second instance refuses to start with an explicit
 * message. The lock lives here rather than in Next.js instrumentation because
 * instrumentation is also compiled for the edge runtime, which cannot import
 * `node:fs`.
 *
 * The server itself is started with `next start` instead of Next's standalone
 * output: with pnpm's symlinked node_modules, standalone copies links into
 * `.next/standalone/node_modules` that point at the pnpm store, which is not
 * part of the image.
 */
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");

// Mirrors src/lib/runtime/paths.ts: the image and compose file always set
// STORYBLOOM_DATA_DIR=/data, so the fallback only matters for local runs, where
// a bare "/data" would resolve to the drive root on Windows.
const DATA_ROOT = path.resolve(process.env.STORYBLOOM_DATA_DIR || path.join(process.cwd(), "data"));
const DB_PATH = path.resolve(
  process.env.STORYBLOOM_DB_PATH || path.join(DATA_ROOT, "db", "storybloom.sqlite"),
);
const MEDIA_ROOT = path.resolve(
  process.env.STORYBLOOM_MEDIA_DIR || path.join(DATA_ROOT, "media"),
);
const LOCK_PATH = path.join(path.dirname(DB_PATH), "instance.lock");
const PORT = process.env.PORT || "3000";
// Mirrors src/lib/fonts/font-paths.ts and font-fontconfig.ts.
const FONTS_ROOT = path.resolve(
  process.env.STORYBLOOM_FONTS_DIR || path.join(DATA_ROOT, "fonts"),
);
const BUILTIN_FONT_ROOT = path.resolve(
  process.env.STORYBLOOM_BUILTIN_FONT_DIR || path.join(process.cwd(), "assets", "fonts", "builtin"),
);
const FONTCONFIG_PATH = path.join(FONTS_ROOT, "fonts.conf");

/**
 * fontconfig reads FONTCONFIG_FILE once per process. Writing the file and
 * setting the variable here (before `next start`) is what makes both the
 * shipped fonts and the admin uploads resolvable for PDF/cover rendering.
 */
function prepareFontconfig() {
  fs.mkdirSync(FONTS_ROOT, { recursive: true, mode: 0o700 });
  const escape = (value) =>
    value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const dirs = [
    "/usr/share/fonts",
    "/usr/local/share/fonts",
    "/usr/share/fonts/truetype",
    BUILTIN_FONT_ROOT,
    FONTS_ROOT,
  ];
  const xml = [
    '<?xml version="1.0"?>',
    '<!DOCTYPE fontconfig SYSTEM "fonts.dtd">',
    "<fontconfig>",
    ...dirs.map((dir) => `  <dir>${escape(dir)}</dir>`),
    `  <cachedir>${escape(path.join(FONTS_ROOT, ".cache"))}</cachedir>`,
    "</fontconfig>",
    "",
  ].join("\n");
  fs.writeFileSync(FONTCONFIG_PATH, xml, { mode: 0o600 });
  if (!process.env.FONTCONFIG_FILE) process.env.FONTCONFIG_FILE = FONTCONFIG_PATH;
  console.info(`[fonts] fontconfig configured: ${FONTCONFIG_PATH}`);
}

function readLock() {
  try {
    const parsed = JSON.parse(fs.readFileSync(LOCK_PATH, "utf8"));
    return typeof parsed.pid === "number" ? parsed : null;
  } catch {
    return null;
  }
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function acquireLock() {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true, mode: 0o700 });
  fs.mkdirSync(MEDIA_ROOT, { recursive: true, mode: 0o700 });

  const existing = readLock();
  if (existing && existing.pid !== process.pid && isProcessAlive(existing.pid)) {
    console.error(
      `[runtime] 另一个 StoryBloom 实例（pid ${existing.pid}，启动于 ${
        existing.startedAt || "未知时间"
      }）正在使用同一数据目录 ${DATA_ROOT}。本部署只支持单副本：请先停止已有实例，` +
        "或为本实例配置独立的 STORYBLOOM_DATA_DIR。",
    );
    process.exit(1);
  }

  fs.writeFileSync(
    LOCK_PATH,
    `${JSON.stringify({
      version: 1,
      pid: process.pid,
      startedAt: new Date().toISOString(),
    })}\n`,
    { mode: 0o600 },
  );
  console.info(`[runtime] instance lock acquired: ${LOCK_PATH}`);
}

function releaseLock() {
  try {
    const existing = readLock();
    if (existing && existing.pid === process.pid) fs.rmSync(LOCK_PATH, { force: true });
  } catch {
    // Best effort: a stale lock is taken over on the next boot.
  }
}

acquireLock();
try {
  prepareFontconfig();
} catch (error) {
  // Missing fontconfig must not stop the server: PDF export falls back instead.
  console.error("[fonts] fontconfig setup failed", error);
}

const nextBin = require.resolve("next/dist/bin/next");
const child = spawn(process.execPath, [nextBin, "start", "-p", String(PORT), "-H", "0.0.0.0"], {
  stdio: "inherit",
  env: process.env,
});

function shutdown(signal) {
  child.kill(signal);
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

child.on("exit", (code, signal) => {
  releaseLock();
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 0);
});