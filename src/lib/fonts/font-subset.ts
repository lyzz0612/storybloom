import "server-only";

import crypto from "node:crypto";
import subsetFont from "subset-font";
import { BOOK_FONT_PREVIEW_TEXT } from "@/lib/fonts/font-catalog";

/**
 * CJK faces are 15–25 MB; shipping them whole would make the reader wait for
 * tens of megabytes. The web route therefore subsets a font to the characters
 * that actually appear in the book, and caches the result in memory.
 */

const MAX_CACHE_ENTRIES = 32;
/** A book rarely needs more than a few hundred distinct characters. */
const MAX_SUBSET_CHARS = 1200;
/** Punctuation, digits and latin are always kept so labels never show tofu. */
const BASE_CHARS = " abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.,:;!?'\"()[]{}<>/\\-—_+=%&@#…、。，！？：；「」『』《》〈〉（）【】";

const cache = new Map<string, Buffer>();

/**
 * Unique characters to keep, in a stable order, capped to keep URLs short.
 *
 * The style panels' sample copy is always part of the result: a book-scoped
 * `@font-face` overrides the global rule for the same family, so without this a
 * book whose text misses "鞋" would paint the preview line in the fallback font
 * and two different fonts would look identical in the admin list.
 */
export function subsetCharacters(text: string) {
  const characters = new Set<string>(`${BASE_CHARS}${BOOK_FONT_PREVIEW_TEXT}`);
  for (const character of text) {
    if (characters.size >= MAX_SUBSET_CHARS) break;
    characters.add(character);
  }
  return [...characters].join("");
}

function remember(key: string, data: Buffer) {
  cache.set(key, data);
  while (cache.size > MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

export function clearFontSubsetCache() {
  cache.clear();
}

/**
 * Subsets `source` to `text` as WOFF2. A failure (an exotic CFF table, say)
 * falls back to the original file: slower, but the book still renders with the
 * chosen font instead of failing the whole page.
 */
export async function subsetFontForWeb(input: {
  id: string;
  version: string;
  source: Buffer;
  format: "ttf" | "otf" | "woff2";
  text: string;
}) {
  const characters = subsetCharacters(input.text);
  const key = `${input.id}:${input.version}:${crypto.createHash("sha1").update(characters).digest("hex")}`;
  const cached = cache.get(key);
  if (cached) {
    remember(key, cached);
    return { data: cached, contentType: "font/woff2" };
  }

  let data: Buffer;
  let contentType = "font/woff2";
  try {
    const result = await subsetFont(input.source, characters, { targetFormat: "woff2" });
    data = Buffer.isBuffer(result) ? result : Buffer.from(result);
  } catch (cause) {
    console.warn(`[fonts] 字体 ${input.id} 子集化失败，返回完整文件`, cause);
    data = input.source;
    contentType = input.format === "otf" ? "font/otf" : "font/ttf";
  }
  remember(key, data);
  return { data, contentType };
}
