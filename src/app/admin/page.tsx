import type { Metadata } from "next";
import AdminHome from "./AdminHome";
import AdminShell from "./AdminShell";

export const metadata: Metadata = {
  title: "后台 | StoryBloom",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default function AdminPage() {
  return (
    <AdminShell section="home" title="概览">
      <AdminHome />
    </AdminShell>
  );
}
