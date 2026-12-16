import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { AuthenticationError, requireAuthenticatedUser } from "@/lib/auth/session";
import { deleteBook, getBook } from "@/lib/books/book-publish-store";
import { setBookPublic } from "@/lib/books/book-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
};

const visibilitySchema = z.object({ public: z.boolean() });

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireAuthenticatedUser(request);
    const body = await request.json().catch(() => null);
    const parsed = visibilitySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "公开设置无效。" },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }
    const { id } = await context.params;
    const book = setBookPublic(user.id, id, parsed.data.public);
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
    console.error("[books] visibility update failed", error);
    return NextResponse.json(
      { error: "公开设置暂时无法保存，请稍后再试。" },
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
