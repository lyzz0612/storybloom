import type { Metadata } from "next";
import type { ReactNode } from "react";
import { requirePageSession } from "@/lib/auth/require-page-session";

export const dynamic = "force-dynamic";

// The page itself is a client component, so its metadata lives here.
export const metadata: Metadata = {
  title: "家庭角色库 | StoryBloom",
  robots: { index: false, follow: true },
};

export default async function FamilyLayout({ children }: { children: ReactNode }) {
  await requirePageSession("/family");
  return children;
}
