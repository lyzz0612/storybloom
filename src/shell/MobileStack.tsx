"use client";

import React, { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "@phosphor-icons/react";

/** Let the App Router own history and scroll restoration. Never send a deep
 * link visitor back to an external page via the in-app return control. */
export default function MobileStack({ pathname, back }: { pathname: string; back: string | null }) {
  const router = useRouter();
  const previous = useRef<string[]>([]);
  const current = useRef(pathname);
  const popped = useRef(false);
  useEffect(() => {
    function onPop() { popped.current = location.pathname !== current.current; }
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  useEffect(() => {
    if (pathname === current.current) return;
    const stack = previous.current;
    if (!back) stack.length = 0;
    else if (popped.current && stack.at(-1) === pathname) stack.pop();
    else stack.push(current.current);
    current.current = pathname;
    popped.current = false;
  }, [pathname, back]);

  if (!back) return null;
  return <button type="button" aria-label="返回" onClick={() => {
    if (previous.current.length) router.back();
    else router.replace(back);
  }}><ArrowLeft size={22} aria-hidden /></button>;
}
