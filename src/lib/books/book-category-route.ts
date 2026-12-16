import { NextResponse } from "next/server";
import { AuthenticationError, requireAuthenticatedUser } from "@/lib/auth/session";
import { BookCategoryError } from "@/lib/books/book-category-store";

const headers = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
};

/** Shared auth/error mapping for the category endpoints. */
export async function bookCategoryResponse(
  request: Request,
  operation: (userId: string) => Promise<object | null> | object | null,
) {
  try {
    const user = await requireAuthenticatedUser(request);
    const result = await operation(user.id);
    if (!result) {
      throw new BookCategoryError("CATEGORY_NOT_FOUND", "没有找到这个分类。");
    }
    return NextResponse.json(result, { headers });
  } catch (error) {
    if (error instanceof AuthenticationError) {
      return NextResponse.json({ error: error.message }, { status: 401, headers });
    }
    if (error instanceof BookCategoryError) {
      const status =
        error.code === "CATEGORY_NOT_FOUND" ? 404
          : error.code === "CATEGORY_DUPLICATE" ? 409
            : 400;
      return NextResponse.json({ error: error.message }, { status, headers });
    }
    console.error("[book-categories] request failed", error);
    return NextResponse.json(
      { error: "分类暂时无法读取或保存，请稍后再试。" },
      { status: 500, headers },
    );
  }
}
