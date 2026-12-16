import { NextResponse } from "next/server";
import { findPublicBookOwner } from "@/lib/books/book-store";
import { guessContentType, readMediaObject } from "@/lib/media/media-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BOOK_ASSET_PATTERN = /^(?:cover|back|page-\d{2})\.webp$/;
// Short-lived so unpublishing stops new readers without a redeploy.
const PUBLIC_CACHE = "public, max-age=60";

/**
 * Images of a shared book, readable without a session. A private or missing
 * book answers with the same 404 so book ids cannot be probed.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string; asset: string }> },
) {
  const { id, asset } = await context.params;
  if (!BOOK_ASSET_PATTERN.test(asset)) {
    return new NextResponse(null, { status: 404 });
  }

  const owner = findPublicBookOwner(id);
  if (!owner) return new NextResponse(null, { status: 404 });

  const object = await readMediaObject("books", `${owner}/${id}/${asset}`).catch(
    () => null,
  );
  if (!object) return new NextResponse(null, { status: 404 });

  return new NextResponse(new Uint8Array(object.data), {
    status: 200,
    headers: {
      "Content-Type": guessContentType(asset),
      "Content-Length": String(object.byteSize),
      "Cache-Control": PUBLIC_CACHE,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
