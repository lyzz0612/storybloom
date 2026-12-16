import { NextResponse } from "next/server";
import { ADMIN_NO_STORE, adminErrorResponse, requireAdmin } from "@/lib/admin/admin-session";
import { fontExportStatus, listBookFonts } from "@/lib/fonts/font-registry";
import {
  FontUploadError,
  deleteUploadedFont,
  installUploadedFont,
  listFontAudit,
  setUploadedFontEnabled,
} from "@/lib/fonts/font-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** The admin console is password-only, so the audit actor comes from the env. */
function adminActor() {
  return process.env.ADMIN_ACCOUNT?.trim() || "admin";
}

function payload() {
  return {
    fonts: listBookFonts({ includeDisabled: true }),
    audit: listFontAudit(10),
    export: fontExportStatus(),
  };
}

function errorResponse(error: unknown) {
  if (error instanceof FontUploadError) {
    return NextResponse.json({ error: error.message }, { status: error.status, headers: ADMIN_NO_STORE });
  }
  return adminErrorResponse(error);
}

export function GET(request: Request) {
  try {
    requireAdmin(request);
    return NextResponse.json(payload(), { headers: ADMIN_NO_STORE });
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * Uploads stream straight to the staging file (no multipart, no full-body
 * buffering); metadata travels in the query string. A body over the class limit
 * is cut off mid-stream and rejected.
 */
export async function POST(request: Request) {
  try {
    requireAdmin(request);
    const params = new URL(request.url).searchParams;
    const usageParam = params.get("usage");
    if (usageParam !== "title" && usageParam !== "body") {
      throw new FontUploadError("请选择字体用途（标题类或正文类）。");
    }
    if (!request.body) throw new FontUploadError("请选择要上传的字体文件。");
    const kindParam = params.get("kind");

    await installUploadedFont({
      stream: request.body,
      fileName: params.get("fileName") ?? "",
      name: params.get("name") ?? "",
      usage: usageParam,
      kind: kindParam === "serif" || kindParam === "sans" ? kindParam : undefined,
      licenseConfirmed: params.get("licenseConfirmed") === "1",
      licenseText: params.get("licenseText") ?? "",
      actor: adminActor(),
    });
    return NextResponse.json(payload(), { headers: ADMIN_NO_STORE });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PUT(request: Request) {
  try {
    requireAdmin(request);
    const body = await request.json().catch(() => null);
    const id = body && typeof body === "object" ? (body as { id?: unknown }).id : null;
    const enabled = body && typeof body === "object" ? (body as { enabled?: unknown }).enabled : null;
    if (typeof id !== "string" || !id || typeof enabled !== "boolean") {
      throw new FontUploadError("请求格式不正确。");
    }
    setUploadedFontEnabled(id, enabled, adminActor());
    return NextResponse.json(payload(), { headers: ADMIN_NO_STORE });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: Request) {
  try {
    requireAdmin(request);
    const id = new URL(request.url).searchParams.get("id") ?? "";
    if (!id) throw new FontUploadError("缺少字体标识。");
    await deleteUploadedFont(id, adminActor());
    return NextResponse.json(payload(), { headers: ADMIN_NO_STORE });
  } catch (error) {
    return errorResponse(error);
  }
}
