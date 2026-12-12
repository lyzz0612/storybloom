"use client";

import { usePathname } from "next/navigation";
import { Analytics } from "@vercel/analytics/next";
import { useEffect, useState } from "react";
import {
  ANALYTICS_CONSENT_EVENT,
  ANALYTICS_CONSENT_STORAGE_KEY,
  isPublicAnalyticsPath,
  isPublicAnalyticsUrl,
  readAnalyticsConsent,
  type AnalyticsConsentStatus,
} from "@/lib/analytics-consent";

/**
 * Analytics stays off until the visitor opts in from the privacy page. There is
 * no first-visit banner: an undecided device simply sends nothing.
 */
export default function AnalyticsConsentManager() {
  const pathname = usePathname();
  const [status, setStatus] = useState<AnalyticsConsentStatus>("undecided");

  useEffect(() => {
    const refresh = () => setStatus(readAnalyticsConsent());
    const onStorage = (event: StorageEvent) => {
      if (event.key === ANALYTICS_CONSENT_STORAGE_KEY) refresh();
    };
    refresh();
    window.addEventListener(ANALYTICS_CONSENT_EVENT, refresh);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(ANALYTICS_CONSENT_EVENT, refresh);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const analyticsAllowed =
    status === "granted" && isPublicAnalyticsPath(pathname);

  return analyticsAllowed ? (
    <Analytics
      beforeSend={(event) =>
        readAnalyticsConsent() === "granted" &&
        isPublicAnalyticsUrl(event.url, window.location.origin)
          ? event
          : null
      }
    />
  ) : null;
}
