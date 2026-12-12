import type { Metadata } from "next";
import AdminShell from "../AdminShell";
import AdminSystem from "../AdminSystem";

export const metadata: Metadata = {
  title: "系统 | StoryBloom 后台",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default function AdminSystemPage() {
  return (
    <AdminShell section="system" title="系统">
      <AdminSystem />
    </AdminShell>
  );
}
