import AccountSettingsPanel from "@/components/account/AccountSettingsPanel";
import { requirePageSession } from "@/lib/auth/require-page-session";

export const metadata = {
  title: "数据与隐私 | StoryBloom",
};

export default async function SettingsPage() {
  await requirePageSession("/user/settings");
  return <AccountSettingsPanel />;
}
