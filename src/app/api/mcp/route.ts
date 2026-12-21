import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { applyAiConnections } from "@/lib/admin/ai-settings";
import { applyStoredSettings } from "@/lib/admin/app-settings";
import { resolveMcpPrincipal } from "@/lib/mcp/credential-store";
import { createStorybloomMcpServer } from "@/lib/mcp/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

function noStore(response: Response) {
  response.headers.set("Cache-Control", "private, no-store, max-age=0");
  response.headers.set("X-Content-Type-Options", "nosniff");
  return response;
}

export async function POST(request: Request) {
  const principal = resolveMcpPrincipal(request);
  if (!principal) {
    return noStore(Response.json(
      { jsonrpc: "2.0", error: { code: -32001, message: "MCP 密钥无效或已失效。" }, id: null },
      { status: 401, headers: { "WWW-Authenticate": "Bearer realm=\"storybloom\"" } },
    ));
  }

  applyStoredSettings();
  applyAiConnections();
  const server = createStorybloomMcpServer(principal);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
    maxRequestBodySize: 16 * 1024 * 1024,
  });
  try {
    await server.connect(transport);
    return noStore(await transport.handleRequest(request));
  } catch (error) {
    console.error("[mcp] request failed", error);
    return noStore(Response.json(
      { jsonrpc: "2.0", error: { code: -32603, message: "MCP 请求处理失败。" }, id: null },
      { status: 500 },
    ));
  } finally {
    await server.close().catch(() => undefined);
  }
}
