import { bookFontFaceRule } from "@/lib/fonts/font-catalog";

/**
 * Injects the `@font-face` rule for one registry font. The URL carries the
 * book's own characters, so the browser downloads a WOFF2 subset (tens of KB)
 * instead of the 15–25 MB source. A missing or disabled font simply 404s and
 * the CSS stack from book-layout falls back to the default family.
 *
 * Rendered late in the page it also overrides the root layout's global face for
 * the same family, so a book gets its exact character coverage while the admin
 * panels keep the global subset.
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
  const rule = bookFontFaceRule(fontId, text);
  const css = weight === "100 900" ? rule : rule.replace("font-weight:100 900", `font-weight:${weight}`);
  return <style>{css}</style>;
}
