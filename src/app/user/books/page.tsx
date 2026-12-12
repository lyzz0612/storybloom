import UnifiedStoryLibrary from "@/components/account/UnifiedStoryLibrary";
import { requirePageSession } from "@/lib/auth/require-page-session";
import { pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata({
  path: "/user/books",
  title: "我的绘本 | StoryBloom",
  description: "查看专属绘本和账号同步状态，继续阅读或管理本地绘本。",
  noindex: true,
});

export default async function MyBooksPage() {
  await requirePageSession("/user/books");
  return <UnifiedStoryLibrary />;
}
