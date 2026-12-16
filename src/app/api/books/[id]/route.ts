import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { AuthenticationError, requireAuthenticatedUser } from "@/lib/auth/session";
import { BookCategoryError, setBookCategory } from "@/lib/books/book-category-store";
import { deleteBook, getBook } from "@/lib/books/book-publish-store";
import { setBookPublic } from "@/lib/books/book-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
};

// A book's editable state stays a single PATCH: either the home-page visibility
// or the category; `categoryId: null` means uncategorized.
const updateSchema = z.union([
  z.object({ public: z.boolean() }),
  z.object({ categoryId: z.string().min(1).max(64).nullable() }),
]);

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireAuthenticatedUser(request);
    const body = await request.json().catch(() => null);
    const parsed = updateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "绘本设置无效。" },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }
    const { id } = await context.params;
    const book = "public" in parsed.data
      ? setBookPublic(user.id, id, parsed.data.public)
      : setBookCategory(user.id, id, parsed.data.categoryId);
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
    if (error instanceof BookCategoryError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.code === "CATEGORY_NOT_FOUND" ? 404 : 400, headers: NO_STORE_HEADERS },
      );
    }
    console.error("[books] update failed", error);
    return NextResponse.json(
      { error: "绘本设置暂时无法保存，请稍后再试。" },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}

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
