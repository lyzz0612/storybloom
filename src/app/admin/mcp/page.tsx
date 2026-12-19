import type { Metadata } from "next";
import McpCredentialPanel from "@/components/mcp/McpCredentialPanel";
import AdminShell from "../AdminShell";

export const metadata: Metadata = {
  title: "MCP | StoryBloom 后台",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default function AdminMcpPage() {
  return (
    <AdminShell section="mcp" title="MCP">
      <McpCredentialPanel audience="admin" />
    </AdminShell>
  );
}
