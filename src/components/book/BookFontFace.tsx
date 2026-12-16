import { bookFontWebFamily } from "@/lib/fonts/font-catalog";

/**
 * Injects the `@font-face` rule for one registry font. The URL carries the
 * book's own characters, so the browser downloads a WOFF2 subset (tens of KB)
 * instead of the 15–25 MB source. A missing or disabled font simply 404s and
 * the CSS stack from book-layout falls back to the default family.
 */
export default function BookFontFace({
  fontId,
  text,
  weight = "100 900",
}: {
  fontId?: string;
  /** Characters used by the book; capped to keep the URL sane. */
  text: string;
  weight?: string;
}) {
  if (!fontId) return null;
  const family = bookFontWebFamily(fontId);
  // Unique characters only, and a hard cap: the whole URL has to survive the
  // reverse proxies in front of a self-hosted deployment. Characters beyond the
  // cap fall back glyph-by-glyph to the rest of the CSS stack.
  const characters = [...new Set(text)].join("").slice(0, 600);
  const url = `/api/fonts/${encodeURIComponent(fontId)}?text=${encodeURIComponent(characters)}`;
  const css = `@font-face{font-family:"${family}";src:url("${url}");font-style:normal;font-weight:${weight};font-display:swap;}`;
  return <style>{css}</style>;
}
