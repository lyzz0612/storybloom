"use client";

import { useEffect, useState } from "react";
import {
  BOOK_FONT_GLOBAL_WEB_TEXT,
  bookFontFacesCss,
  type BookFontOption,
} from "@/lib/fonts/font-catalog";

/**
 * Root-layout font plumbing: one `@font-face` per available registry font so
 * every surface (admin layout preview, draft cover/back panel, reader, editor)
 * renders the same faces even when the visitor has none of them installed.
 *
 * The registry is fetched once per page load; a book page additionally injects
 * its own subset later in the tree, which wins for that book's characters.
 */

const FONTS_CHANGED_EVENT = "storybloom:fonts-changed";

let cached: Promise<BookFontOption[]> | null = null;

function loadFontOptions() {
  if (!cached) {
    cached = fetch("/api/fonts", { credentials: "same-origin", cache: "no-store" })
      .then((response) => (response.ok ? response.json() : { fonts: [] }))
      .then((body: { fonts?: BookFontOption[] }) => body.fonts ?? [])
      .catch(() => {
        // Let the next navigation retry instead of caching the failure.
        cached = null;
        return [];
      });
  }
  return cached;
}

/** Tells the mounted root component to re-read the registry after an upload. */
export function notifyBookFontsChanged() {
  if (typeof window === "undefined") return;
  cached = null;
  window.dispatchEvent(new Event(FONTS_CHANGED_EVENT));
}

export default function BookFontFaces({
  initialFonts = [],
  text = BOOK_FONT_GLOBAL_WEB_TEXT,
}: {
  /** Server-rendered registry snapshot so the first paint already has the faces. */
  initialFonts?: BookFontOption[];
  text?: string;
}) {
  const [fonts, setFonts] = useState<BookFontOption[]>(initialFonts);

  useEffect(() => {
    let live = true;
    const load = () => {
      void loadFontOptions().then((options) => {
        if (!live) return;
        // Uploads/renames happen after the page was rendered: keep the list fresh
        // without re-rendering when nothing changed.
        setFonts((current) =>
          current.length === options.length && current.every((font, index) => font.id === options[index]?.id)
            ? current
            : options,
        );
      });
    };
    const refresh = () => {
      cached = null;
      load();
    };
    load();
    window.addEventListener(FONTS_CHANGED_EVENT, refresh);
    return () => {
      live = false;
      window.removeEventListener(FONTS_CHANGED_EVENT, refresh);
    };
  }, []);

  if (!fonts.length) return null;
  return <style data-storybloom-fonts="">{bookFontFacesCss(fonts, text)}</style>;
}
