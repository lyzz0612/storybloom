import { NextResponse } from "next/server";
import { JsonChatError } from "@/lib/ai/json-chat";
import { ADMIN_NO_STORE, adminErrorResponse, requireAdmin } from "@/lib/admin/admin-session";
import {
  SettingsError,
  applyStoredSettings,
  isMasterKeyConfigured,
} from "@/lib/admin/app-settings";
import {
  applyAiConnections,
  listAiConnections,
  probeAndSaveAiConnection,
  type AiConnectionInput,
} from "@/lib/admin/ai-settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function connectionsResponse() {
  return NextResponse.json(
    { connections: listAiConnections(), masterKeyConfigured: isMasterKeyConfigured() },
    { headers: ADMIN_NO_STORE },
  );
}

export async function GET(request: Request) {
  try {
    requireAdmin(request);
    applyStoredSettings();
    applyAiConnections();
    return connectionsResponse();
  } catch (error) {
    return adminErrorResponse(error);
  }
}

/** Body: `{ capability, baseUrl, apiKey, model, format }` for one card. */
export async function PUT(request: Request) {
  try {
    requireAdmin(request);
    applyStoredSettings();
    applyAiConnections();
    const body = (await request.json().catch(() => null)) as AiConnectionInput | null;
    if (!body || typeof body !== "object") {
      throw new SettingsError("缺少配置内容。");
    }
    await probeAndSaveAiConnection(body);
    return connectionsResponse();
  } catch (error) {
    if (error instanceof SettingsError || error instanceof JsonChatError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status, headers: ADMIN_NO_STORE },
      );
    }
    return adminErrorResponse(error);
  }
}
