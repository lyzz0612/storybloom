import { inspirationResponse } from "@/lib/inspirations/inspiration-route";
import { createInspiration, listInspirations } from "@/lib/inspirations/inspiration-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return inspirationResponse(request, userId => ({ inspirations: listInspirations(userId) }));
}

export function POST(request: Request) {
  return inspirationResponse(request, async userId => {
    const input = await request.json().catch(() => null);
    return { inspiration: await createInspiration(userId, input) };
  });
}
