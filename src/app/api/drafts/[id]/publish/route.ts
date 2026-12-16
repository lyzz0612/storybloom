import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { AuthenticationError, requireAuthenticatedUser } from "@/lib/auth/session";
import { publishDraft, type PublishDraftTarget } from "@/lib/books/book-publish-store";
import { BookStoreError } from "@/lib/books/book-store";

export const runtime = "nodejs";
export const maxDuration = 120;

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

/**
 * Both fields are optional: an empty body keeps the default "replace the book
 * this draft already produced, or create one".
 */
const targetSchema = z
  .object({
    bookId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional(),
    asNew: z.boolean().optional(),
  })
  .refine((value) => !(value.bookId && value.asNew), {
    message: "替换已有绘本与发布为新绘本只能选一个。",
  });

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireAuthenticatedUser(request);
    const { id } = await context.params;
    const body = await request.json().catch(() => ({}));
    const parsed = targetSchema.safeParse(body ?? {});
    if (!parsed.success) {
      return NextResponse.json({ error: "发布方式无效。" }, { status: 400, headers });
    }
    const target: PublishDraftTarget = parsed.data.bookId
      ? { mode: "replace", bookId: parsed.data.bookId }
      : parsed.data.asNew
        ? { mode: "new" }
        : { mode: "auto" };
    const book = await publishDraft(user.id, id, target);
    return NextResponse.json({ book }, { headers });
  } catch (error) {
    if (error instanceof AuthenticationError) {
      return NextResponse.json({ error: error.message }, { status: 401, headers });
    }
    if (error instanceof BookStoreError) {
      const status = error.code === "BOOK_NOT_FOUND"
        ? 404
        : error.code === "BOOK_REPLACE_CONFLICT"
          ? 409
          : 400;
      return NextResponse.json({ error: error.message }, { status, headers });
    }
    console.error("[drafts] publish failed", error);
    return NextResponse.json({ error: "绘本暂时无法发布，请稍后再试。" }, { status: 500, headers });
  }
}
