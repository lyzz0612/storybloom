import { NextRequest, NextResponse } from "next/server";
import { AuthenticationError, requireAuthenticatedUser } from "@/lib/auth/session";
import { BookExportError } from "@/lib/books/book-export";
import { publishBookToR2 } from "@/lib/books/book-r2-publish";
import { R2ConfigError } from "@/lib/storage/r2-config";
import { R2UploadError, R2DeleteError } from "@/lib/storage/r2-upload";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
};

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireAuthenticatedUser(request);
    const { id } = await context.params;
    const result = await publishBookToR2(user.id, id);
    return NextResponse.json({ bookId: id, keys: result.keys }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    if (error instanceof AuthenticationError) {
      return NextResponse.json({ error: error.message }, { status: 401, headers: NO_STORE_HEADERS });
    }
    if (error instanceof R2ConfigError) {
      return NextResponse.json({ error: error.message }, { status: error.status, headers: NO_STORE_HEADERS });
    }
    if (error instanceof R2UploadError || error instanceof R2DeleteError) {
      return NextResponse.json({ error: error.message }, { status: error.status, headers: NO_STORE_HEADERS });
    }
    if (error instanceof BookExportError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.code === "BOOK_NOT_FOUND" ? 404 : 409, headers: NO_STORE_HEADERS },
      );
    }
    console.error("[books] R2 export failed", error);
    return NextResponse.json(
      { error: "发布到 R2 失败，请稍后再试。" },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
