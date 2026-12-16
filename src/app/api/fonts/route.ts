import { listBookFontOptions } from "@/lib/fonts/font-registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Enabled fonts for the root-layout `@font-face` injection and the style
 * pickers. Font names are not secret, and signed-out visitors must be able to
 * render a shared book page, so this route stays public.
 */
export function GET() {
  try {
    return Response.json(
      { fonts: listBookFontOptions() },
      { headers: { "Cache-Control": "private, no-store, max-age=0" } },
    );
  } catch (error) {
    console.error("[fonts] list failed", error);
    // The layout keeps rendering; every stack falls back to the legacy families.
    return Response.json({ fonts: [] }, { headers: { "Cache-Control": "private, no-store, max-age=0" } });
  }
}
