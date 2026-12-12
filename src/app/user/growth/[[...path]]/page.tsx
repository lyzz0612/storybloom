import { redirect } from "next/navigation";

/**
 * The growth shelf used to live under the account area. Keep bookmarked links
 * working while the shelf is a first-class tab at `/growth`.
 */
function normalizePathSegment(segment: string) {
  try {
    // Next may hand over either the decoded or the raw segment depending on
    // where the request came from; normalize both to one encoded form.
    return encodeURIComponent(decodeURIComponent(segment));
  } catch {
    return encodeURIComponent(segment);
  }
}

export default async function LegacyGrowthRedirect({
  params,
  searchParams,
}: {
  params: Promise<{ path?: string[] }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { path } = await params;
  const query = searchParams ? await searchParams : {};
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item) search.append(key, item);
    }
  }
  const suffix = path?.length
    ? `/${path.map(normalizePathSegment).join("/")}`
    : "";
  const queryString = search.toString();
  redirect(`/growth${suffix}${queryString ? `?${queryString}` : ""}`);
}
