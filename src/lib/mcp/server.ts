import "server-only";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { McpPrincipal } from "./credential-store";
import { executeMcpCommand } from "./command-registry";
import { adminMcpTools } from "./tools/admin";
import { userMcpTools } from "./tools/user";
import { registerMcpResources } from "./resources";

export function createStorybloomMcpServer(principal: McpPrincipal) {
  const server = new McpServer(
    { name: "storybloom", version: "1.0.0" },
    { capabilities: { tools: {}, resources: {} } },
  );
  const tools = principal.role === "admin" ? adminMcpTools : userMcpTools;
  for (const tool of tools) {
    server.registerTool(tool.name, {
      title: tool.title,
      description: `${tool.description} 先以 cmd=describe 查看命令和输入结构。`,
      inputSchema: {
        cmd: z.string().describe("命令名；describe 返回全部命令、JSON Schema 与确认要求"),
        input: z.record(z.unknown()).optional().describe("该 cmd 的输入对象"),
      },
      annotations: { title: tool.title, openWorldHint: false },
    }, async args => executeMcpCommand(tool, principal, args));
  }
  registerMcpResources(server, principal);
  return server;
}
