import { NextResponse } from "next/server";
import { deleteAccountContent, summarizeAccount } from "@/lib/account/account-store";
import { AuthenticationError, requireAuthenticatedUser } from "@/lib/auth/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const NO_STORE = { "Cache-Control": "private, no-store, max-age=0" };
const CONFIRMATION = "DELETE_MY_CONTENT";

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export async function GET(request: Request) {
  try {
    const user = await requireAuthenticatedUser(request);
    return json({ counts: summarizeAccount(user.id) });
  } catch (error) {
    if (error instanceof AuthenticationError) return json({ error: error.message }, 401);
    console.error("[account-data] summary failed", error);
    return json({ error: "暂时无法读取账户数据。" }, 500);
  }
}

/** Deletes the user's own books, family characters and voices; the account stays. */
export async function DELETE(request: Request) {
  try {
    const user = await requireAuthenticatedUser(request);
    const body = (await request.json().catch(() => null)) as { confirmation?: unknown } | null;
    if (body?.confirmation !== CONFIRMATION) {
      return json({ error: "请确认删除操作。" }, 400);
    }
    await deleteAccountContent(user.id);
    return json({ ok: true, counts: summarizeAccount(user.id) });
  } catch (error) {
    if (error instanceof AuthenticationError) return json({ error: error.message }, 401);
    console.error("[account-data] delete failed", error);
    return json({ error: "暂时无法删除账户数据，请稍后重试。" }, 500);
  }
}