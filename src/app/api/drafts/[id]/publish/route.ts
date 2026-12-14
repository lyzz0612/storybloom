import { NextRequest, NextResponse } from "next/server";
import { AuthenticationError, requireAuthenticatedUser } from "@/lib/auth/session";
import { publishDraft } from "@/lib/books/book-publish-store";
import { BookStoreError } from "@/lib/books/book-store";

export const runtime = "nodejs";
export const maxDuration = 120;

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireAuthenticatedUser(request);
    const { id } = await context.params;
    const book = await publishDraft(user.id, id);
    return NextResponse.json({ book }, { headers });
  } catch (error) {
    if (error instanceof AuthenticationError) {
      return NextResponse.json({ error: error.message }, { status: 401, headers });
    }
    if (error instanceof BookStoreError) {
      const status = error.code === "BOOK_NOT_FOUND" ? 404 : 400;
      return NextResponse.json({ error: error.message }, { status, headers });
    }
    console.error("[drafts] publish failed", error);
    return NextResponse.json({ error: "绘本暂时无法发布，请稍后再试。" }, { status: 500, headers });
  }
}
