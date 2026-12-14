import Studio from "@/features/draft/workspace/Studio";
import { pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata({
  path: "/drafts",
  title: "绘本草稿 | StoryBloom",
  description: "编辑绘本草稿，调整分镜、插画与角色，预览并发布绘本。",
  noindex: true,
});

export default async function DraftPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <Studio key={id} id={id} />;
}
