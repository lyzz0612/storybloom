import { NextResponse } from "next/server";
import { ADMIN_NO_STORE, adminErrorResponse, requireAdmin } from "@/lib/admin/admin-session";
import {
  StylePresetError,
  createLayoutPreset,
  deleteLayoutPreset,
  listLayoutPresets,
  resetLayoutPreset,
  updateLayoutPreset,
} from "@/lib/book-style-presets";

export const dynamic = "force-dynamic";

function parseBody(body: unknown) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new StylePresetError("请求格式不正确。");
  }
  return body as Record<string, unknown>;
}

export function GET(request: Request) {
  try {
    requireAdmin(request);
    return NextResponse.json({ presets: listLayoutPresets() }, { headers: ADMIN_NO_STORE });
  } catch (error) {
    return adminErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    requireAdmin(request);
    const body = parseBody(await request.json().catch(() => null));
    createLayoutPreset(body);
    return NextResponse.json({ presets: listLayoutPresets() }, { headers: ADMIN_NO_STORE });
  } catch (error) {
    return adminErrorResponse(error);
  }
}

export async function PUT(request: Request) {
  try {
    requireAdmin(request);
    const body = parseBody(await request.json().catch(() => null));
    if (body.reset === true) resetLayoutPreset(body.id);
    else updateLayoutPreset(body);
    return NextResponse.json({ presets: listLayoutPresets() }, { headers: ADMIN_NO_STORE });
  } catch (error) {
    return adminErrorResponse(error);
  }
}

export function DELETE(request: Request) {
  try {
    requireAdmin(request);
    deleteLayoutPreset(new URL(request.url).searchParams.get("id") ?? "");
    return NextResponse.json({ presets: listLayoutPresets() }, { headers: ADMIN_NO_STORE });
  } catch (error) {
    return adminErrorResponse(error);
  }
}
