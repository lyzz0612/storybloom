import React, { type ReactNode } from "react";
import Link from "next/link";
import { BookOpen, CaretRight } from "@phosphor-icons/react";
import type { pageInfo } from "./nav";
import styles from "./Shell.module.css";

export function Brand() {
  return <Link className={styles.brand} href="/" aria-label="StoryBloom 首页">
    <BookOpen size={28} weight="duotone" aria-hidden /> StoryBloom
  </Link>;
}

export default function DesktopShell({ page, actions }: { page: ReturnType<typeof pageInfo>; actions?: ReactNode }) {
  return <div className={styles.desktopBar}>
    <div className={styles.crumbs} aria-label="当前位置">
      <Link href="/">StoryBloom</Link>
      <CaretRight aria-hidden size={12} />
      {page.back && <><Link href={page.root.href}>{page.root.label}</Link><CaretRight aria-hidden size={12} /></>}
      <strong>{page.title}</strong>
    </div>
    {actions}
  </div>;
}
