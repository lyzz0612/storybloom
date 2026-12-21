import { NextResponse } from "next/server";
import { isMasterKeyConfigured, SettingsError } from "@/lib/admin/app-settings";
import { AuthenticationError, requireAuthenticatedUser } from "@/lib/auth/session";
import { getMcpCredential, rotateMcpCredential } from "@/lib/mcp/credential-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store, max-age=0" };

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

function errorResponse(error: unknown) {
  if (error instanceof AuthenticationError) return json({ error: error.message }, 401);
  if (error instanceof SettingsError) return json({ error: error.message }, error.status);
  console.error("[account-mcp] request failed", error);
  return json({ error: "MCP 密钥操作失败，请稍后重试。" }, 500);
}

export async function GET(request: Request) {
  try {
    const user = await requireAuthenticatedUser(request);
    const reveal = new URL(request.url).searchParams.get("reveal") === "1";
    return json({
      credential: getMcpCredential("user", user.id, reveal),
      masterKeyConfigured: isMasterKeyConfigured(),
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireAuthenticatedUser(request);
    return json({
      credential: rotateMcpCredential("user", user.id),
      masterKeyConfigured: true,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
