import { NextResponse } from "next/server";
import { ADMIN_NO_STORE, adminErrorResponse, requireAdmin } from "@/lib/admin/admin-session";
import { isMasterKeyConfigured, SettingsError } from "@/lib/admin/app-settings";
import { getMcpCredential, rotateMcpCredential } from "@/lib/mcp/credential-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: ADMIN_NO_STORE });
}

export function GET(request: Request) {
  try {
    requireAdmin(request);
    const reveal = new URL(request.url).searchParams.get("reveal") === "1";
    return json({
      credential: getMcpCredential("admin", "default", reveal),
      masterKeyConfigured: isMasterKeyConfigured(),
    });
  } catch (error) {
    return adminErrorResponse(error);
  }
}

export function POST(request: Request) {
  try {
    requireAdmin(request);
    return json({ credential: rotateMcpCredential("admin"), masterKeyConfigured: true });
  } catch (error) {
    if (error instanceof SettingsError) return json({ error: error.message }, error.status);
    return adminErrorResponse(error);
  }
}
