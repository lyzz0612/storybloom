import { NextResponse } from "next/server";
import { ADMIN_NO_STORE, adminErrorResponse, requireAdmin } from "@/lib/admin/admin-session";
import { applyStoredSettings } from "@/lib/admin/app-settings";
import { lastMediaSweep, orphanGraceDays, sweepOrphanDraftMedia } from "@/lib/drafts/media-sweep";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function mediaResponse(extra: Record<string, unknown> = {}) {
  return NextResponse.json(
    { graceDays: orphanGraceDays(), last: lastMediaSweep(), ...extra },
    { headers: ADMIN_NO_STORE },
  );
}

/** Storage maintenance: the retention window and the last sweep result. */
export async function GET(request: Request) {
  try {
    requireAdmin(request);
    applyStoredSettings();
    return mediaResponse();
  } catch (error) {
    return adminErrorResponse(error);
  }
}

/** Runs the orphan sweep immediately and reports what it removed. */
export async function POST(request: Request) {
  try {
    requireAdmin(request);
    applyStoredSettings();
    const { removed, bytes } = await sweepOrphanDraftMedia();
    return mediaResponse({ removed, bytes });
  } catch (error) {
    return adminErrorResponse(error);
  }
}
