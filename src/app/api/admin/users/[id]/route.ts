import { NextResponse } from "next/server";
import { ADMIN_NO_STORE, adminErrorResponse, requireAdmin } from "@/lib/admin/admin-session";
import {
  UserInputError,
  deleteUser,
  findUserById,
  resetUserPassword,
  setUserDailyLimit,
  setUserDisabled,
  toPublicUser,
} from "@/lib/auth/users";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

function notFound() {
  return NextResponse.json({ error: "没有找到这个用户。" }, { status: 404, headers: ADMIN_NO_STORE });
}

/**
 * Body accepts any of: `password` (reset, signs the user out everywhere),
 * `disabled` (disabling also signs out), `dailyLimit` (number or null).
 */
export async function PATCH(request: Request, context: RouteContext) {
  try {
    requireAdmin(request);
    const { id } = await context.params;
    if (!findUserById(id)) return notFound();
    const body = (await request.json().catch(() => null)) as {
      password?: unknown;
      disabled?: unknown;
      dailyLimit?: unknown;
    } | null;
    if (!body) throw new UserInputError("缺少要修改的内容。");
    if (typeof body.password === "string") await resetUserPassword(id, body.password);
    if (typeof body.disabled === "boolean") setUserDisabled(id, body.disabled);
    if ("dailyLimit" in body) {
      const value = body.dailyLimit;
      setUserDailyLimit(
        id,
        value === null || value === "" ? null : typeof value === "number" ? value : Number.NaN,
      );
    }
    return NextResponse.json({ user: toPublicUser(findUserById(id)!) }, { headers: ADMIN_NO_STORE });
  } catch (error) {
    return adminErrorResponse(error);
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  try {
    requireAdmin(request);
    const { id } = await context.params;
    return (await deleteUser(id))
      ? new NextResponse(null, { status: 204, headers: ADMIN_NO_STORE })
      : notFound();
  } catch (error) {
    return adminErrorResponse(error);
  }
}