import { NextResponse } from "next/server";
import { findPublicBookOwner } from "@/lib/books/book-store";
import { guessContentType, readMediaObject } from "@/lib/media/media-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BOOK_ASSET_PATTERN = /^(?:cover|back|page-\d{2})\.webp$/;
// Versioned URLs may be cached forever; a bare one is short-lived so
// unpublishing (and re-exporting) stops new readers without a redeploy.
const VERSIONED_CACHE = "public, max-age=31536000, immutable";
const UNVERSIONED_CACHE = "public, max-age=60";

/**
 * Images of a shared book, readable without a session. A private or missing
 * book answers with the same 404 so book ids cannot be probed.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string; asset: string }> },
) {
  const { id, asset } = await context.params;
  if (!BOOK_ASSET_PATTERN.test(asset)) {
    return new NextResponse(null, { status: 404 });
  }

  const versioned = new URL(request.url).searchParams.has("v");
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
      "Cache-Control": versioned ? VERSIONED_CACHE : UNVERSIONED_CACHE,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
