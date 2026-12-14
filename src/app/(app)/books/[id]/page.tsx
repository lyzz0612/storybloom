import Reader from "@/features/reader/Reader";
import { pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata({
  path: "/books",
  title: "已发布绘本 | StoryBloom",
  description: "阅读已经发布的家庭绘本，或把它复制成新草稿继续修改。",
  noindex: true,
});

export default async function PublishedBookPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <Reader key={id} id={id} />;
}
