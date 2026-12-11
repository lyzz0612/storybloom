/** @type {import('next').NextConfig} */
const nextConfig = {
  async headers() {
    return [{ source: "/sw.js", headers: [
      { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
      { key: "Service-Worker-Allowed", value: "/" },
    ] }];
  },
  serverExternalPackages: ["puppeteer", "ws", "better-sqlite3"],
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