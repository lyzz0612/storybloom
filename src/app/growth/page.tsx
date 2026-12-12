import AccountGrowthLibrary from "@/components/growth/AccountGrowthLibrary";
import type { GrowthDataSource } from "@/components/growth/growth-source-model";
import { requirePageSession } from "@/lib/auth/require-page-session";
import { pageMetadata } from "@/lib/seo";
import styles from "./growth.module.css";

export const metadata = pageMetadata({
  path: "/growth",
  title: "成长 | StoryBloom",
  description: "查看和管理当前设备与本人私有云端中的家庭成长记录。",
  noindex: true,
});

export default async function GrowthPage({
  searchParams,
}: {
  searchParams?: Promise<{ source?: string | string[] }>;
}) {
  await requirePageSession("/growth");
  const params = searchParams ? await searchParams : {};
  const rawSource = Array.isArray(params.source) ? params.source[0] : params.source;
  const requestedSource: GrowthDataSource | undefined =
    rawSource === "cloud" || rawSource === "local" ? rawSource : undefined;
  return (
    <div className={styles.page}>
      <div className={styles.shell}>
        <AccountGrowthLibrary requestedSource={requestedSource} />
      </div>
    </div>
  );
}
