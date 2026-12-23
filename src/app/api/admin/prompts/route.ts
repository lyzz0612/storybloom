import { ADMIN_NO_STORE, adminErrorResponse, requireAdmin } from "@/lib/admin/admin-session";
import { listAdminPrompts, savePromptOverride } from "@/lib/ai/prompts";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  try {
    requireAdmin(request);
    return Response.json({ prompts: listAdminPrompts() }, { headers: ADMIN_NO_STORE });
  } catch (error) {
    return adminErrorResponse(error);
  }
}

export async function PUT(request: Request) {
  try {
    requireAdmin(request);
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return Response.json({ error: "请求格式不正确" }, { status: 400, headers: ADMIN_NO_STORE });
    }
    const prompts = savePromptOverride(body as { id: unknown; system?: unknown; timeoutSeconds?: unknown; reset?: unknown });
    return Response.json({ prompts }, { headers: ADMIN_NO_STORE });
  } catch (error) {
    return adminErrorResponse(error);
  }
}
