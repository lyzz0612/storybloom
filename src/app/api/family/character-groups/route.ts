import { NextResponse } from "next/server";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import { FAMILY_NO_STORE, familyErrorResponse } from "@/lib/family/family-route-helpers";
import { createCharacterGroup, listCharacterGroups } from "@/lib/family/family-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const user = await requireAuthenticatedUser(request);
    return NextResponse.json(
      { groups: listCharacterGroups(user.id) },
      { headers: FAMILY_NO_STORE },
    );
  } catch (error) {
    return familyErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireAuthenticatedUser(request);
    const body = (await request.json().catch(() => null)) as { name?: unknown } | null;
    return NextResponse.json(
      { group: createCharacterGroup(user.id, body?.name) },
      { headers: FAMILY_NO_STORE },
    );
  } catch (error) {
    return familyErrorResponse(error);
  }
}
