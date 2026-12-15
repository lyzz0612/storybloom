import { NextResponse } from "next/server";
import { ADMIN_NO_STORE, adminErrorResponse, requireAdmin } from "@/lib/admin/admin-session";
import { BookExportError } from "@/lib/books/book-export";
import { publishBookToR2 } from "@/lib/books/book-r2-publish";
import { getBookWithOwnerForAdmin } from "@/lib/books/book-store";
import { R2ConfigError } from "@/lib/storage/r2-config";
import { R2UploadError } from "@/lib/storage/r2-upload";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    requireAdmin(request);
    const { id } = await context.params;
    const found = getBookWithOwnerForAdmin(id);
    if (!found) {
      return NextResponse.json({ error: "没有找到这本已发布绘本。" }, { status: 404, headers: ADMIN_NO_STORE });
    }
    const result = await publishBookToR2(found.userId, found.book.id);
    return NextResponse.json({ bookId: found.book.id, keys: result.keys }, { headers: ADMIN_NO_STORE });
  } catch (error) {
    if (error instanceof R2ConfigError) {
      return NextResponse.json({ error: error.message }, { status: error.status, headers: ADMIN_NO_STORE });
    }
    if (error instanceof R2UploadError) {
      return NextResponse.json({ error: error.message }, { status: error.status, headers: ADMIN_NO_STORE });
    }
    if (error instanceof BookExportError) {
      return NextResponse.json({ error: error.message }, { status: error.code === "BOOK_NOT_FOUND" ? 404 : 409, headers: ADMIN_NO_STORE });
    }
    return adminErrorResponse(error);
  }
}
