import Collection from "@/features/me/Collection";

export const metadata = { title: "我的草稿 | StoryBloom" };

export default function DraftsPage() {
  return <Collection kind="drafts" />;
}
