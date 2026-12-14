import React from "react";
import type { pageInfo } from "./nav";
import MobileStack from "./MobileStack";
import styles from "./Shell.module.css";

export default function MobileShell({ page, pathname }: { page: ReturnType<typeof pageInfo>; pathname: string }) {
  return <div className={styles.mobileBar} hidden={!page.back}>
    <MobileStack pathname={pathname} back={page.back} />
    <strong>{page.title}</strong>
  </div>;
}
