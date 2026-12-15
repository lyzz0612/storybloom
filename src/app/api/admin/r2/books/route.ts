import { NextResponse } from "next/server";
import { ADMIN_NO_STORE, adminErrorResponse, requireAdmin } from "@/lib/admin/admin-session";
import { listBooksForAdmin } from "@/lib/books/book-store";
import { readR2ConfigStatus } from "@/lib/storage/r2-config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    requireAdmin(request);
    const status = readR2ConfigStatus();
    return NextResponse.json(
      {
        books: listBooksForAdmin(),
        configReady: status.ready,
        configError: status.ready ? null : status.error,
      },
      { headers: ADMIN_NO_STORE },
    );
  } catch (error) {
    return adminErrorResponse(error);
  }
}
