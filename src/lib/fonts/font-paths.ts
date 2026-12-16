import "server-only";

import path from "node:path";
import { getDataRoot } from "@/lib/runtime/paths";

/** Uploaded fonts live beside the database under the single data root. */
export function getFontsRoot() {
  const configured = process.env.STORYBLOOM_FONTS_DIR?.trim();
  return path.resolve(configured || path.join(getDataRoot(), "fonts"));
}

/** The four fonts shipped with the image; overridable for custom deployments. */
export function getBuiltinFontRoot() {
  const configured = process.env.STORYBLOOM_BUILTIN_FONT_DIR?.trim();
  return path.resolve(configured || path.join(process.cwd(), "assets", "fonts", "builtin"));
}

export function uploadedFontDirectory(id: string) {
  return path.join(getFontsRoot(), id);
}
