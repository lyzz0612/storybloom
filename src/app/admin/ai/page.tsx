import type { Metadata } from "next";
import AdminAiConfig from "../AdminAiConfig";
import AdminShell from "../AdminShell";

export const metadata: Metadata = {
  title: "AI 配置 | StoryBloom 后台",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default function AdminAiPage() {
  return (
    <AdminShell section="ai" title="AI 配置">
      <AdminAiConfig />
    </AdminShell>
  );
}
