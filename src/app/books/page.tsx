import PublishedBookShelf from "@/components/story/PublishedBookShelf";
import { pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata({
  path: "/books",
  title: "已发布绘本 | StoryBloom",
  description: "查看已经发布的家庭绘本。",
  noindex: true,
});

export default function BooksPage() {
  return <PublishedBookShelf />;
}
