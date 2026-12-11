import { NextResponse } from "next/server";
import { ADMIN_NO_STORE, adminErrorResponse, requireAdmin } from "@/lib/admin/admin-session";
import {
  SettingsError,
  applyStoredSettings,
  isMasterKeyConfigured,
  listSettings,
  saveSettings,
} from "@/lib/admin/app-settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function settingsResponse() {
  return NextResponse.json(
    { settings: listSettings(), masterKeyConfigured: isMasterKeyConfigured() },
    { headers: ADMIN_NO_STORE },
  );
}

export async function GET(request: Request) {
  try {
    requireAdmin(request);
    applyStoredSettings();
    return settingsResponse();
  } catch (error) {
    return adminErrorResponse(error);
  }
}

/** Body: `{ values: { KEY: "value" | null } }`; null or "" clears back to env. */
export async function PUT(request: Request) {
  try {
    requireAdmin(request);
    applyStoredSettings();
    const body = (await request.json().catch(() => null)) as {
      values?: Record<string, unknown>;
    } | null;
    if (!body?.values || typeof body.values !== "object") {
      throw new SettingsError("缺少配置内容。");
    }
    const changes: Record<string, string | null> = {};
    for (const [key, value] of Object.entries(body.values)) {
      changes[key] = value === null ? null : String(value);
    }
    saveSettings(changes);
    return settingsResponse();
  } catch (error) {
    if (error instanceof SettingsError) {
      return NextResponse.json({ error: error.message }, { status: error.status, headers: ADMIN_NO_STORE });
    }
    return adminErrorResponse(error);
  }
}