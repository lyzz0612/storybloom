import type { Metadata } from "next";
import type { ReactNode } from "react";
import { cookies } from "next/headers";
import AccountShell from "@/components/account/AccountShell";
import { SESSION_COOKIE, resolveSessionToken } from "@/lib/auth/session";
import styles from "./user.module.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  robots: { index: false, follow: true },
  title: "我的 | StoryBloom",
  description: "账号、绘本、成长记录与数据设置。",
};

export default async function UserLayout({ children }: { children: ReactNode }) {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const user = token ? resolveSessionToken(token) : null;

  if (!user) {
    return <main className={styles.publicShell}>{children}</main>;
  }

  return <AccountShell>{children}</AccountShell>;
}
