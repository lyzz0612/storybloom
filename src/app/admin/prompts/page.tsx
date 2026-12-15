import type { Metadata } from "next";
import AdminShell from "../AdminShell";
import AdminPrompts from "./AdminPrompts";

export const metadata: Metadata = {
  title: "提示词管理 | StoryBloom 后台",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default function PromptsPage() {
  return <AdminShell section="prompts" title="提示词管理"><AdminPrompts /></AdminShell>;
}
