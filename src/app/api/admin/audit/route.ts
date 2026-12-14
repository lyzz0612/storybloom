import { ADMIN_NO_STORE, adminErrorResponse, requireAdmin } from "@/lib/admin/admin-session";
import { isAuditCategory, readAiAudit } from "@/lib/admin/ai-audit";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  try {
    requireAdmin(request);
    const category = new URL(request.url).searchParams.get("category") ?? "story_prose";
    if (!isAuditCategory(category)) return Response.json({ error: "未知审计分类" }, { status: 400, headers: ADMIN_NO_STORE });
    return Response.json(readAiAudit(category), { headers: ADMIN_NO_STORE });
  } catch (error) {
    return adminErrorResponse(error);
  }
}
