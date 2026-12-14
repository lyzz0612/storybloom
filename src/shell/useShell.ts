"use client";

import { useSyncExternalStore } from "react";
import { desktopQuery } from "./nav";

export type Shell = "mobile" | "desktop";

function snapshot(): Shell {
  return window.matchMedia(desktopQuery).matches ? "desktop" : "mobile";
}

function subscribe(notify: () => void) {
  const media = window.matchMedia(desktopQuery);
  const sync = () => {
    document.documentElement.dataset.shell = snapshot();
    notify();
  };
  // The viewport can change between the head script and hydration.
  sync();
  media.addEventListener("change", sync);
  return () => media.removeEventListener("change", sync);
}

export function useShell(): Shell | null {
  // Neither SSR nor hydration assumes a viewport. The pre-paint data attribute
  // styles the same DOM until interactive behavior can subscribe to the query.
  return useSyncExternalStore(subscribe, snapshot, () => null);
}
