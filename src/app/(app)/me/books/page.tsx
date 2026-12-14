import Collection from "@/features/me/Collection";

export const metadata = { title: "我的绘本 | StoryBloom" };

export default function BooksPage() {
  return <Collection kind="books" />;
}
