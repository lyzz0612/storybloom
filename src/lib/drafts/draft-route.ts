import "server-only";
import { AuthenticationError, requireAuthenticatedUser } from "@/lib/auth/session";
import { DraftStoreError } from "./draft-store";
import { JsonChatError } from "@/lib/ai/json-chat";

const headers = { "Cache-Control": "private, no-store" };

export async function draftRequest(request: Request, action: (userId: string) => unknown) {
  try {
    const user = await requireAuthenticatedUser(request);
    if (Number(request.headers.get("content-length")) > 64 * 1024 * 1024) {
      return Response.json({ error: "草稿数据过大" }, { status: 413, headers });
    }
    const result = await action(user.id);
    return result == null
      ? Response.json({ error: "找不到该内容" }, { status: 404, headers })
      : Response.json(result, { headers });
  } catch (error) {
    if (error instanceof JsonChatError) return Response.json({ error: error.message }, { status: error.status, headers });
    if (error instanceof AuthenticationError) return Response.json({ error: error.message }, { status: 401, headers });
    if (error instanceof DraftStoreError || error instanceof SyntaxError) {
      return Response.json({ error: error instanceof DraftStoreError ? error.message : "请求格式不正确" }, { status: 400, headers });
    }
    console.error("[drafts] request failed", error);
    return Response.json({ error: "草稿读写失败，请稍后重试" }, { status: 500, headers });
  }
}

export async function draftBody(request: Request) {
  const body = await request.json();
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new SyntaxError();
  return body;
}
