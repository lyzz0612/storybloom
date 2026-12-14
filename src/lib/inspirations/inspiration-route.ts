import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { AuthenticationError, requireAuthenticatedUser } from "@/lib/auth/session";
import { InspirationError } from "./inspiration-store";

const headers = { "Cache-Control": "private, no-store" };

export async function inspirationResponse(
  request: Request,
  operation: (userId: string) => Promise<object | null> | object | null,
) {
  try {
    const user = await requireAuthenticatedUser(request);
    if (Number(request.headers.get("content-length")) > 72 * 1024 * 1024) {
      throw new InspirationError("照片过大，请压缩后上传。", 413);
    }
    const result = await operation(user.id);
    if (!result) throw new InspirationError("找不到这条灵感。", 404);
    return NextResponse.json(result, { headers });
  } catch (error) {
    if (error instanceof AuthenticationError || error instanceof InspirationError) {
      return NextResponse.json({ error: error.message }, { status: error.status, headers });
    }
    if (error instanceof ZodError) {
      return NextResponse.json({ error: "灵感内容无效，请检查日期、孩子、记录及照片。" }, { status: 400, headers });
    }
    console.error("[inspirations] request failed", error);
    return NextResponse.json({ error: "灵感暂时无法读写，请稍后再试。" }, { status: 500, headers });
  }
}
