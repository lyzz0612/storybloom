"use client";

import React from "react";
import AdaptivePanel, { type PanelProps } from "./AdaptivePanel";

export default function DesktopDrawer(props: PanelProps) {
  return <AdaptivePanel {...props} mode="desktop" />;
}
