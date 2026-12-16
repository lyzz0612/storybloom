import { readFile, stat } from "node:fs/promises";
import { NextResponse } from "next/server";

import { getAuthenticatedUser } from "@/lib/auth/session";
import { guessContentType, resolveMediaPath } from "@/lib/media/media-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Media bytes are served from the persistent data directory through this route,
 * never from a static directory: the directory is a bind mount outside the image
 * and holds private material (children's photos, family voice samples).
 *
 * Access: per-user buckets store objects under `<userId>/…` and are served only
 * to that signed-in user. `story-audio` is a shared narration cache keyed by a
 * hash of the text, so any signed-in user may read it.
 */
const SHARED_BUCKETS = new Set(["story-audio"]);
const MAX_MEDIA_BYTES = 16 * 1024 * 1024;

// A `?v=` token changes whenever the bytes behind a fixed path change (a book
// re-export), so versioned URLs can be cached forever while bare paths cannot.
const VERSIONED_CACHE = "private, max-age=31536000, immutable";
const UNVERSIONED_CACHE = "private, max-age=60";

export async function GET(
  request: Request,
  context: { params: Promise<{ bucket: string; path: string[] }> },
) {
  const { bucket, path: segments } = await context.params;
  const user = await getAuthenticatedUser(request);
  if (!user) return new NextResponse(null, { status: 404 });
  if (!SHARED_BUCKETS.has(bucket) && segments[0] !== user.id) {
    // Same response as "missing" so other users' paths cannot be probed.
    return new NextResponse(null, { status: 404 });
  }

  let resolved: { absolutePath: string; relativePath: string };
  try {
    resolved = resolveMediaPath(bucket, segments.join("/"));
  } catch {
    // Path rejection and "not found" share one response so a probe cannot tell
    // an invalid path from a missing object.
    return new NextResponse(null, { status: 404 });
  }

  let size: number;
  try {
    const info = await stat(resolved.absolutePath);
    if (!info.isFile()) return new NextResponse(null, { status: 404 });
    size = info.size;
  } catch {
    return new NextResponse(null, { status: 404 });
  }

  if (size > MAX_MEDIA_BYTES) {
    return NextResponse.json(
      { error: "媒体文件超过允许的大小上限。" },
      { status: 413 },
    );
  }

  // Media files are capped at 16 MB above; read them whole instead of piping a
  // file stream. A client that aborts a streamed request can otherwise raise an
  // uncaught "ReadableStream is already closed" and take the server down.
  let data: Buffer;
  try {
    data = await readFile(resolved.absolutePath);
  } catch {
    return new NextResponse(null, { status: 404 });
  }

  const versioned = new URL(request.url).searchParams.has("v");
  return new NextResponse(new Uint8Array(data), {
    status: 200,
    headers: {
      "Content-Type": guessContentType(resolved.relativePath),
      "Content-Length": String(size),
      "Cache-Control": versioned ? VERSIONED_CACHE : UNVERSIONED_CACHE,
      "X-Content-Type-Options": "nosniff",
    },
  });
}