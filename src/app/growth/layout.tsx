import type { ReactNode } from "react";
import { requirePageSession } from "@/lib/auth/require-page-session";

export const dynamic = "force-dynamic";

export default async function GrowthLayout({ children }: { children: ReactNode }) {
  await requirePageSession("/growth");
  return children;
}