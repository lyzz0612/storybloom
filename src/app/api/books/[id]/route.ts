import { NextRequest, NextResponse } from "next/server";
import { AuthenticationError, requireAuthenticatedUser } from "@/lib/auth/session";
import { deleteBook, getBook } from "@/lib/books/book-publish-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
};

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireAuthenticatedUser(request);
    const { id } = await context.params;
    await deleteBook(user.id, id);
    return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    if (error instanceof AuthenticationError) {
      return NextResponse.json(
        { error: error.message },
        { status: 401, headers: NO_STORE_HEADERS },
      );
    }
    console.error("[books] delete failed", error);
    return NextResponse.json(
      { error: "绘本暂时无法删除，请稍后再试。" },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireAuthenticatedUser(request);
    const { id } = await context.params;
    const book = getBook(user.id, id);
    if (!book) {
      return NextResponse.json(
        { error: "没有找到这本绘本。" },
        { status: 404, headers: NO_STORE_HEADERS },
      );
    }
    return NextResponse.json({ book }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    if (error instanceof AuthenticationError) {
      return NextResponse.json(
        { error: error.message },
        { status: 401, headers: NO_STORE_HEADERS },
      );
    }
    console.error("[books] read failed", error);
    return NextResponse.json(
      { error: "绘本暂时无法读取，请稍后再试。" },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
