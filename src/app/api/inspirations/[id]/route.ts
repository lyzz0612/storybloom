import { inspirationResponse } from "@/lib/inspirations/inspiration-route";
import { deleteInspiration, getInspiration, updateInspiration } from "@/lib/inspirations/inspiration-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export function GET(request: Request, { params }: Context) {
  return inspirationResponse(request, async userId => {
    const inspiration = getInspiration(userId, (await params).id);
    return inspiration && { inspiration };
  });
}

export function PATCH(request: Request, { params }: Context) {
  return inspirationResponse(request, async userId => {
    const patch = await request.json().catch(() => null);
    const inspiration = await updateInspiration(userId, (await params).id, patch);
    return inspiration && { inspiration };
  });
}

export function DELETE(request: Request, { params }: Context) {
  return inspirationResponse(request, async userId => {
    const ok = await deleteInspiration(userId, (await params).id);
    return ok ? { ok } : null;
  });
}
