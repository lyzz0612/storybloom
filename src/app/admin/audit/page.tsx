import type { Metadata } from "next";
import AdminShell from "../AdminShell";
import AdminAudit from "./AdminAudit";

export const metadata: Metadata = {
  title: "AI 审计 | StoryBloom 后台",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default function AuditPage() {
  return <AdminShell section="audit" title="AI 审计"><AdminAudit /></AdminShell>;
}
