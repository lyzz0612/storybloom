import "server-only";

import { BOOK_FONT_STACKS, type BookStyleTokens } from "@/lib/book-layout";
import { requiresRestartForPdf } from "@/lib/fonts/font-fontconfig";
import { resolveBookFont } from "@/lib/fonts/font-registry";

/**
 * PDF pages are drawn with SVG text resolved through fontconfig, so the family
 * written into the SVG must be a name fontconfig can match. A font that was
 * deleted, disabled or installed after the renderer booted falls back to the
 * legacy serif/sans stack instead of failing the export.
 */

export interface PdfFontSelection {
  /** Family passed to the SVG `font-family` attribute. */
  family: string;
  fontId?: string;
  fellBack: boolean;
  warning?: string;
}

export function resolvePdfFontSelection(tokens: BookStyleTokens): PdfFontSelection {
  const fallback = BOOK_FONT_STACKS[tokens.font];
  if (!tokens.fontId) return { family: fallback, fellBack: false };

  const entry = resolveBookFont(tokens.fontId);
  if (!entry) {
    return { family: fallback, fellBack: true, warning: `字体「${tokens.fontId}」已不存在，PDF 已回落默认字体。` };
  }
  if (!entry.enabled) {
    return { family: fallback, fellBack: true, warning: `字体「${entry.name}」已停用，PDF 已回落默认字体。` };
  }
  if (requiresRestartForPdf({ installedAt: entry.installedAt, source: entry.source })) {
    return {
      family: fallback,
      fellBack: true,
      warning: `字体「${entry.name}」需要重启容器后才会在 PDF/封面成图中生效，本次导出已回落默认字体。`,
    };
  }
  return { family: entry.family, fontId: entry.id, fellBack: false };
}
