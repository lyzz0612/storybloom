import type { Metadata } from "next";
import AdminShell from "../AdminShell";
import AdminUsers from "../AdminUsers";

export const metadata: Metadata = {
  title: "用户管理 | StoryBloom 后台",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default function AdminUsersPage() {
  return (
    <AdminShell section="users" title="用户管理">
      <AdminUsers />
    </AdminShell>
  );
}
