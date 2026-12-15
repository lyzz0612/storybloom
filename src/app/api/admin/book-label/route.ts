import { NextResponse } from "next/server";
import { ADMIN_NO_STORE, adminErrorResponse, requireAdmin } from "@/lib/admin/admin-session";
import { StylePresetError, getBookLabel, saveBookLabel } from "@/lib/book-style-presets";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  try {
    requireAdmin(request);
    return NextResponse.json({ label: getBookLabel() }, { headers: ADMIN_NO_STORE });
  } catch (error) {
    return adminErrorResponse(error);
  }
}

export async function PUT(request: Request) {
  try {
    requireAdmin(request);
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new StylePresetError("请求格式不正确。");
    }
    return NextResponse.json({ label: saveBookLabel(body) }, { headers: ADMIN_NO_STORE });
  } catch (error) {
    return adminErrorResponse(error);
  }
}
