import CreationHub from "@/features/create/hub/CreationHub";
import { PageHeader } from "@/ui";

export const metadata = { title: "创作 | StoryBloom" };

export default function CreatePage() {
  return <main>
    <PageHeader title="开始创作" description="写一个故事，或把已有的故事画成绘本。" />
    <CreationHub />
  </main>;
}
