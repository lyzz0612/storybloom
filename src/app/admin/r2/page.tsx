import type { Metadata } from "next";
import AdminShell from "../AdminShell";
import AdminR2 from "../AdminR2";

export const metadata: Metadata = {
  title: "R2 配置 | StoryBloom 后台",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default function AdminR2Page() {
  return (
    <AdminShell section="r2" title="R2 配置">
      <AdminR2 />
    </AdminShell>
  );
}
