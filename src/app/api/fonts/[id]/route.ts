import { readFontSourceForWeb } from "@/lib/fonts/font-registry";
import { subsetFontForWeb } from "@/lib/fonts/font-subset";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Serves one registry font to the browser. `text` is the book's own character
 * set, so the response is a small WOFF2 subset (a few dozen KB) instead of the
 * 15–25 MB CJK source. Missing or disabled fonts answer 404 and the reader's
 * CSS stack falls back to the default family.
 */

type Context = { params: Promise<{ id: string }> };

/** Short sample for previews that do not pass a text. */
const DEFAULT_TEXT = "永小满蹲在门口，系好了鞋带。";
const MAX_TEXT_LENGTH = 2000;

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(request: Request, { params }: Context) {
  try {
    const { id } = await params;
    const source = readFontSourceForWeb(id);
    if (!source) {
      return new Response("字体不存在或已停用。", { status: 404, headers: { ...NO_STORE, "Content-Type": "text/plain; charset=utf-8" } });
    }
    const requested = new URL(request.url).searchParams.get("text") ?? "";
    const text = requested.slice(0, MAX_TEXT_LENGTH) || DEFAULT_TEXT;
    const { data, contentType } = await subsetFontForWeb({
      id,
      version: source.version,
      source: source.data,
      format: source.format,
      text,
    });
    return new Response(new Uint8Array(data), {
      status: 200,
      headers: {
        "Content-Type": contentType,
        // The URL carries the font id and its character set, so the bytes for a
        // given URL never change.
        "Cache-Control": "public, max-age=31536000, immutable",
        "Content-Length": String(data.byteLength),
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    console.error("[fonts] font file request failed", error);
    return new Response("字体读取失败。", { status: 500, headers: { ...NO_STORE, "Content-Type": "text/plain; charset=utf-8" } });
  }
}
