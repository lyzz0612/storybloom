/** @type {import('next').NextConfig} */
const nextConfig = {
  // Keep the local release build separate from the dev server's `.next`.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  output: "standalone",
  async headers() {
    return [{ source: "/sw.js", headers: [
      { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
      { key: "Service-Worker-Allowed", value: "/" },
    ] }];
  },
  serverExternalPackages: ["puppeteer", "ws", "better-sqlite3", "fontkit", "subset-font", "wawoff2"],
  images: {
    // Serve source images directly; media bytes come from the local media route.
    unoptimized: true,
    remotePatterns: [
      { protocol: "https", hostname: "**.r2.dev" },
      { protocol: "https", hostname: "**.cloudflarestorage.com" },
    ],
  },
};

module.exports = nextConfig;
