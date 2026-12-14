import type { ReactNode } from "react";
import AppShell from "@/shell/AppShell";
import { requirePageSession } from "@/lib/auth/require-page-session";

export const metadata = { robots: { index: false, follow: false } };

export default async function WorkspaceLayout({ children }: { children: ReactNode }) {
  await requirePageSession("/create");
  return <AppShell><div data-workspace="">{children}</div></AppShell>;
}
