import type { Metadata } from "next";
import type { ReactNode } from "react";
import AccountShell from "@/components/account/AccountShell";
import { requirePageSession } from "@/lib/auth/require-page-session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  robots: { index: false, follow: true },
  title: "我的家庭 | StoryBloom",
  description: "查看账号里的绘本、成长记录与家庭资料。",
};

export default async function MeLayout({ children }: { children: ReactNode }) {
  await requirePageSession("/me");
  return <AccountShell>{children}</AccountShell>;
}
