"use client";

import React, { type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Lightbulb, PenNib, UserCircle } from "@phosphor-icons/react";
import { pageInfo, rootNavigation } from "./nav";
import { useShell } from "./useShell";
import DesktopShell, { Brand } from "./DesktopShell";
import MobileShell from "./MobileShell";
import styles from "./Shell.module.css";

const icons = { pen: PenNib, bulb: Lightbulb, user: UserCircle };

export default function AppShell({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  const pathname = usePathname();
  const page = pageInfo(pathname);
  const shell = useShell();

  // Keep a single navigation and a stable content subtree across resizes.
  return <div className={styles.shell} data-app-shell="">
    <aside className={styles.rail}>
      <Brand />
      <nav aria-label="主导航" className={styles.navigation}>
        {rootNavigation.map(item => {
          const Icon = icons[item.icon];
          const active = item.id === page.root.id;
          return <Link key={item.id} href={item.href} aria-current={active ? "page" : undefined}>
            <Icon weight={active ? "fill" : "regular"} size={23} aria-hidden />{item.label}
          </Link>;
        })}
      </nav>
    </aside>
    <div className={styles.workspace}>
      <header className={styles.header}>
        {shell !== "mobile" && <DesktopShell page={page} actions={actions} />}
        {shell !== "desktop" && <MobileShell page={page} pathname={pathname} />}
      </header>
      <div className={styles.content}>{children}</div>
    </div>
  </div>;
}
