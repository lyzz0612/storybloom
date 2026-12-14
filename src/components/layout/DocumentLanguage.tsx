"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

export default function DocumentLanguage({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const english = pathname === "/en" || pathname.startsWith("/en/");
  // The pre-paint script sets data-shell using the viewport before hydration.
  return <html lang={english ? "en" : "zh-CN"} suppressHydrationWarning>{children}</html>;
}
