import { NextResponse } from "next/server";
import { ADMIN_NO_STORE, adminErrorResponse, requireAdmin } from "@/lib/admin/admin-session";
import { applyStoredSettings } from "@/lib/admin/app-settings";
import { getMediaMaintenanceStatus, sweepOrphanDraftMedia } from "@/lib/drafts/media-sweep";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function mediaResponse() {
  return NextResponse.json(getMediaMaintenanceStatus(), { headers: ADMIN_NO_STORE });
}

export function GET(request: Request) {
  try {
    requireAdmin(request);
    applyStoredSettings();
    return mediaResponse();
  } catch (error) {
    return adminErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    requireAdmin(request);
    applyStoredSettings();
    await sweepOrphanDraftMedia();
    return mediaResponse();
  } catch (error) {
    return adminErrorResponse(error);
  }
}
