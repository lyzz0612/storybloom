import "server-only";

import fs from "node:fs";
import path from "node:path";
import { getBuiltinFontRoot, getFontsRoot } from "@/lib/fonts/font-paths";

/**
 * PDF and cover images are rendered by sharp/librsvg, which resolves font
 * families through fontconfig. fontconfig reads `FONTCONFIG_FILE` once per
 * process, so the file is written before the server starts (docker/boot.cjs and
 * src/instrumentation.ts) and lists both the system directories and the
 * built-in/uploaded font directories under the data root.
 */

const SYSTEM_FONT_DIRS = ["/usr/share/fonts", "/usr/local/share/fonts", "/usr/share/fonts/truetype"];

/** Captured once: a later `process.env` change cannot re-init fontconfig. */
let environmentAtStart: boolean | null = null;

function xmlEscape(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function getFontconfigPath() {
  return path.join(getFontsRoot(), "fonts.conf");
}

export function buildFontconfigXml() {
  const dirs = [
    ...SYSTEM_FONT_DIRS,
    getBuiltinFontRoot(),
    getFontsRoot(),
  ];
  const cacheDir = path.join(getFontsRoot(), ".cache");
  return [
    '<?xml version="1.0"?>',
    '<!DOCTYPE fontconfig SYSTEM "fonts.dtd">',
    "<fontconfig>",
    ...dirs.map((dir) => `  <dir>${xmlEscape(dir)}</dir>`),
    `  <cachedir>${xmlEscape(cacheDir)}</cachedir>`,
    "</fontconfig>",
    "",
  ].join("\n");
}

/**
 * Writes the shared fontconfig file and points this process at it. Returns
 * whether the file was already active when the process started, which is what
 * decides "restart the container" for a fresh upload.
 */
export function prepareFontconfig() {
  const confPath = getFontconfigPath();
  fs.mkdirSync(path.dirname(confPath), { recursive: true, mode: 0o700 });
  fs.writeFileSync(confPath, buildFontconfigXml(), { mode: 0o600 });
  // Set before fontconfig's first scan (register()/boot run before any render),
  // so a container restart picks the data directory up without extra flags.
  if (!process.env.FONTCONFIG_FILE) process.env.FONTCONFIG_FILE = confPath;
  if (environmentAtStart === null) {
    environmentAtStart = process.env.FONTCONFIG_FILE === confPath;
  }
  return { confPath, configured: environmentAtStart };
}

export function fontconfigStatus() {
  const confPath = getFontconfigPath();
  const configured = environmentAtStart ?? process.env.FONTCONFIG_FILE === confPath;
  return {
    confPath,
    /** False means this process resolves families from the system config only. */
    configured,
    /** True when an upload can only reach exports after a container restart. */
    requiresRestartForUploads: !configured,
  };
}

/** Start time of this Node process; fonts installed later are not loaded yet. */
function processStartedAt() {
  return Date.now() - Math.round(process.uptime() * 1000);
}

/**
 * fontconfig scans its directories lazily at first use. A font unpacked after
 * that moment is invisible until the container restarts, so exports must fall
 * back instead of rendering with the wrong face.
 */
export function requiresRestartForPdf(input: { installedAt: string; source: "builtin" | "upload" }) {
  const status = fontconfigStatus();
  if (!status.configured) return true;
  const installedAt = Date.parse(input.installedAt);
  if (!Number.isFinite(installedAt)) return false;
  // Built-in files ship with the image, so only uploads can postdate the boot.
  return input.source === "upload" && installedAt > processStartedAt() + 1_000;
}
