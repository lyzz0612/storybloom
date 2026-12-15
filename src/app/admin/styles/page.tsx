import type { Metadata } from "next";
import AdminShell from "../AdminShell";
import AdminStyles from "../AdminStyles";

export const metadata: Metadata = {
  title: "样式 | StoryBloom 后台",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default function StylesPage() {
  return <AdminShell section="styles" title="样式"><AdminStyles /></AdminShell>;
}
