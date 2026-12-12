import { NextRequest, NextResponse } from "next/server";
import { AuthenticationError, requireAuthenticatedUser } from "@/lib/auth/session";
import {
  BookExportError,
  buildBookArchive,
} from "@/lib/books/book-export";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
};

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireAuthenticatedUser(request);
    const { id } = await context.params;
    const { fileName, archive } = await buildBookArchive(user.id, id);

    // ASCII fallback for old clients; modern browsers use the UTF-8 name.
    const asciiName = `storybloom-book-${id}.zip`;
    return new NextResponse(new Uint8Array(archive), {
      status: 200,
      headers: {
        ...NO_STORE_HEADERS,
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        "Content-Length": String(archive.byteLength),
      },
    });
  } catch (error) {
    if (error instanceof AuthenticationError) {
      return NextResponse.json(
        { error: error.message },
        { status: 401, headers: NO_STORE_HEADERS },
      );
    }
    if (error instanceof BookExportError) {
      return NextResponse.json(
        { error: error.message },
        {
          status: error.code === "BOOK_NOT_FOUND" ? 404 : 409,
          headers: NO_STORE_HEADERS,
        },
      );
    }
    console.error("[books] export failed", error);
    return NextResponse.json(
      { error: "绘本暂时无法导出，请稍后再试。" },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
