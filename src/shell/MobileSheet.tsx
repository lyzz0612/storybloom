"use client";

import React from "react";
import AdaptivePanel, { type PanelProps } from "./AdaptivePanel";

export default function MobileSheet(props: PanelProps) {
  return <AdaptivePanel {...props} mode="mobile" />;
}
