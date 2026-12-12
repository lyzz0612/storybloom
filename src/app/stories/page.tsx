import StoryWorkspace from "@/components/story/StoryWorkspace";
import { pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata({
  path: "/stories",
  title: "故事 | StoryBloom",
  description: "先写下或粘贴一个故事，再决定分几页做成绘本。",
  noindex: true,
});

export default function StoriesPage() {
  return <StoryWorkspace />;
}
