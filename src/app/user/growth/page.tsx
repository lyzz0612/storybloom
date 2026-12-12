import AccountGrowthLibrary from "@/components/growth/AccountGrowthLibrary";
import type { GrowthDataSource } from "@/components/growth/growth-source-model";
import { requirePageSession } from "@/lib/auth/require-page-session";
import { pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata({
  path: "/user/growth",
  title: "成长记录 | StoryBloom",
  description: "查看和管理当前设备与本人私有云端中的家庭成长记录。",
  noindex: true,
});

export default async function MyGrowthPage({
  searchParams,
}: {
  searchParams?: Promise<{ source?: string | string[] }>;
}) {
  await requirePageSession("/user/growth");
  const params = searchParams ? await searchParams : {};
  const rawSource = Array.isArray(params.source) ? params.source[0] : params.source;
  const requestedSource: GrowthDataSource | undefined =
    rawSource === "cloud" || rawSource === "local" ? rawSource : undefined;
  return <AccountGrowthLibrary requestedSource={requestedSource} />;
}
