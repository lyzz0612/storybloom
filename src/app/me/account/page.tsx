import AccountMenu from "@/components/account/AccountMenu";
import { pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata({
  path: "/me/account",
  title: "我的 | StoryBloom",
  description: "账号、绘本、家庭角色与数据设置。",
  noindex: true,
});

export default function MyAccountPage() {
  return <AccountMenu />;
}
