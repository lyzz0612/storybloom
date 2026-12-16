import { bookCategoryResponse } from "@/lib/books/book-category-route";
import { deleteBookCategory, renameBookCategory } from "@/lib/books/book-category-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export function PATCH(request: Request, { params }: Context) {
  return bookCategoryResponse(request, async userId => {
    const body = await request.json().catch(() => null);
    return { category: renameBookCategory(userId, (await params).id, body?.name) };
  });
}

export function DELETE(request: Request, { params }: Context) {
  return bookCategoryResponse(request, async userId => {
    const ok = deleteBookCategory(userId, (await params).id);
    return ok ? { ok } : null;
  });
}
