import AccountMenu from "@/components/account/AccountMenu";
import { pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata({
  path: "/user",
  title: "我的 | StoryBloom",
  description: "账号、绘本、成长记录与设置。",
  noindex: true,
});

export default function UserHomePage() {
  return <AccountMenu />;
}
