import { NextResponse } from "next/server";
import { ADMIN_NO_STORE, adminErrorResponse, requireAdmin } from "@/lib/admin/admin-session";
import {
  StylePresetError,
  getBookLabel,
  getBookPageElementDefaults,
  saveBookLabel,
  saveBookPageElementDefaults,
} from "@/lib/book-style-presets";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  try {
    requireAdmin(request);
    return NextResponse.json(
      { label: getBookLabel(), elements: getBookPageElementDefaults() },
      { headers: ADMIN_NO_STORE },
    );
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
    // The label fields and the per-element defaults are saved together so the
    // admin editor never ends up with half of one structure.
    const elements = body.elements === undefined
      ? getBookPageElementDefaults()
      : saveBookPageElementDefaults(body.elements);
    const label = saveBookLabel(body as { text?: unknown; note?: unknown });
    return NextResponse.json({ label, elements }, { headers: ADMIN_NO_STORE });
  } catch (error) {
    return adminErrorResponse(error);
  }
}
