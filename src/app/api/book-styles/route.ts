import { AuthenticationError, requireAuthenticatedUser } from "@/lib/auth/session";
import { listBookStyleOptions } from "@/lib/book-style-presets";

export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  try {
    await requireAuthenticatedUser(request);
    return Response.json(listBookStyleOptions(), { headers });
  } catch (error) {
    if (error instanceof AuthenticationError) {
      return Response.json({ error: error.message }, { status: 401, headers });
    }
    console.error("[book-styles] read failed", error);
    return Response.json({ error: "样式读取失败，请稍后再试" }, { status: 500, headers });
  }
}
