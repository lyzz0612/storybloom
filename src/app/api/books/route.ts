import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { AuthenticationError, requireAuthenticatedUser } from "@/lib/auth/session";
import { BookStoreError, listBooks, publishBook } from "@/lib/books/book-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const MAX_BODY_BYTES = 64 * 1024 * 1024;
const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
};

const pageSchema = z.object({
  kind: z.enum(["cover", "inner", "back"]),
  page: z.number().int().min(0).max(17),
  text: z.string().max(4000),
  imageUrl: z.string().max(12_000_000).optional(),
});

const characterSchema = z.object({
  name: z.string().min(1).max(40),
  role: z.enum(["child", "parent", "grandparent", "sibling", "pet", "other"]),
  appearance: z.string().max(300).optional(),
  familyCharacterId: z.string().uuid().optional(),
});

const publishSchema = z.object({
  bookId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional(),
  title: z.string().min(1).max(120),
  style: z.enum(["watercolor", "cartoon", "fairytale"]),
  pages: z.array(pageSchema).min(3).max(18),
  characters: z.array(characterSchema).max(6).default([]),
});

function errorResponse(error: unknown) {
  if (error instanceof AuthenticationError) {
    return NextResponse.json(
      { error: error.message },
      { status: 401, headers: NO_STORE_HEADERS },
    );
  }
  if (error instanceof BookStoreError) {
    return NextResponse.json(
      { error: error.message },
      {
        status: error.code === "BOOK_NOT_FOUND" ? 404 : 400,
        headers: NO_STORE_HEADERS,
      },
    );
  }
  console.error("[books] request failed", error);
  return NextResponse.json(
    { error: "绘本暂时无法发布或读取，请稍后再试。" },
    { status: 500, headers: NO_STORE_HEADERS },
  );
}

export async function GET(request: NextRequest) {
  try {
    const user = await requireAuthenticatedUser(request);
    return NextResponse.json(
      { books: listBooks(user.id) },
      { headers: NO_STORE_HEADERS },
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requireAuthenticatedUser(request);
    const declaredLength = Number(request.headers.get("content-length") || 0);
    if (declaredLength > MAX_BODY_BYTES) {
      return NextResponse.json(
        { error: "绘本插画过多，无法一次发布。" },
        { status: 413, headers: NO_STORE_HEADERS },
      );
    }

    const body = await request.json().catch(() => null);
    const parsed = publishSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "绘本内容不完整，无法发布。" },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }

    const book = await publishBook(user.id, parsed.data);
    return NextResponse.json({ book }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return errorResponse(error);
  }
}
