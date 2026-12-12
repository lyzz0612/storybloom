import DraftEditor from "@/components/story/DraftEditor";
import { pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata({
  path: "/drafts",
  title: "绘本草稿 | StoryBloom",
  description: "编辑本机绘本草稿：封面、内页与尾页文字，自动保存并保留版本。",
  noindex: true,
});

export default async function DraftPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <DraftEditor draftId={id} />;
}
