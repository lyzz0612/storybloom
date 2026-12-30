import type { Metadata, Viewport } from "next";
import AnalyticsConsentManager from "@/components/analytics/AnalyticsConsentManager";
import TawkToChat from "@/components/analytics/TawkToChat";
import { shellScript } from "@/shell/nav";
import GlobalMiniAudioPlayer from "@/components/layout/GlobalMiniAudioPlayer";
import DocumentLanguage from "@/components/layout/DocumentLanguage";
import { APP_METADATA_BASE } from "@/lib/site-url";
import { DEFAULT_SHARE_IMAGE, homeSearchCopy } from "@/lib/seo";
import WebAppRuntime from "@/components/pwa/WebAppRuntime";
import BookFontFaces from "@/components/book/BookFontFaces";
import { listBookFontOptions } from "@/lib/fonts/font-registry";
import Providers from "./providers";
import "./globals.css";
import "@/ui/tokens.css";

export const metadata: Metadata = {
  manifest: "/manifest.webmanifest",
  applicationName: "StoryBloom",
  appleWebApp: { capable: true, statusBarStyle: "default", title: "StoryBloom" },
  icons: { icon: "/icons/icon-192.png", apple: "/icons/apple-touch-icon.png" },
  metadataBase: APP_METADATA_BASE,
  title: homeSearchCopy("zh").title,
  description:
    "记录孩子真实发生的一件小事，由家长确认事实后生成可朗读、可保存的家庭绘本；也支持从纯想象开始创作。",
  openGraph: {
    title: homeSearchCopy("zh").title,
    description: "记录一个真实时刻，确认事实，再把它变成以后还能翻开的家庭绘本。",
    type: "website",
    siteName: "StoryBloom",
    locale: "zh_CN",
    images: [{ url: DEFAULT_SHARE_IMAGE }],
  },
  twitter: { card: "summary_large_image", images: [DEFAULT_SHARE_IMAGE] },
};

export const viewport: Viewport = {
  width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#fffdf8",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <DocumentLanguage>
      <head>
        <script dangerouslySetInnerHTML={{ __html: shellScript }} />
        {/* Phones with forced dark mode would lighten the book text but keep the paper light. */}
        <meta name="color-scheme" content="only light" />
        <meta
          name="google-site-verification"
          content="q5VVkwXgzlXATGPVkfoAdsMnEVNXDytB0dVufv_eHy8"
        />
        <meta
          name="google-site-verification"
          content="xsZ_hQ8caAKgUqLQD2aFL0SEMPdRJZ_0Fb3yuBxqrc8"
        />
      </head>
      <body data-clarity-mask="true">
        <Providers>
          {/* One @font-face per registry font for every surface in the app. */}
          <BookFontFaces initialFonts={listBookFontOptions()} />
          {children}
          <GlobalMiniAudioPlayer />
        </Providers>
        <WebAppRuntime />
        <AnalyticsConsentManager />
        <TawkToChat />
      </body>
    </DocumentLanguage>
  );
}
