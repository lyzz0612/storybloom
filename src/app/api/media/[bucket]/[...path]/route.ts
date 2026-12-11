import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { NextResponse } from "next/server";

import { guessContentType, resolveMediaPath } from "@/lib/media/media-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Media bytes are served from the persistent data directory through this route,
 * never from a static directory: the directory is a bind mount outside the image
 * and holds private material (children's photos, family voice samples).
 *
 * Access model at this stage: object paths are capability-style
 * (`<userId>/<storyId>/page-01.webp`), so they are only reachable with a leaked
 * URL. Session-gated ownership checks land with the account change, which
 * replaces this comment with an explicit session assertion.
 */
const MAX_MEDIA_BYTES = 16 * 1024 * 1024;

const IMMUTABLE_CACHE = "private, max-age=31536000, immutable";

export async function GET(
  _request: Request,
  context: { params: Promise<{ bucket: string; path: string[] }> },
) {
  const { bucket, path: segments } = await context.params;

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

  const stream = createReadStream(resolved.absolutePath);
  return new NextResponse(stream as unknown as ReadableStream, {
    status: 200,
    headers: {
      "Content-Type": guessContentType(resolved.relativePath),
      "Content-Length": String(size),
      "Cache-Control": IMMUTABLE_CACHE,
      "X-Content-Type-Options": "nosniff",
    },
  });
}