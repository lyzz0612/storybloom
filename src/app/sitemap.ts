import type { MetadataRoute } from "next";
import { bilingualSitemapEntries } from "@/lib/seo-sitemap";
import { toAbsoluteAppUrl } from "@/lib/site-url";

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    ...["/", "/about", "/inspiration"].flatMap((path) => bilingualSitemapEntries(path)),
    ...[
      "/custom",
      "/privacy",
      "/child-family-data",
      "/gifts",
      "/gifts/summer-pocket",
      "/gifts/joy-day",
      "/gifts/birthday-star",
      "/install",
    ].map((path) => ({ url: toAbsoluteAppUrl(path) })),
  ];
}