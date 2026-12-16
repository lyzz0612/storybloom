import { bookCategoryResponse } from "@/lib/books/book-category-route";
import { createBookCategory, listBookCategories } from "@/lib/books/book-category-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return bookCategoryResponse(request, userId => ({ categories: listBookCategories(userId) }));
}

export function POST(request: Request) {
  return bookCategoryResponse(request, async userId => {
    const body = await request.json().catch(() => null);
    return { category: createBookCategory(userId, body?.name) };
  });
}
