import { z } from "zod";
import { toJsonSchemaCompat } from "@modelcontextprotocol/sdk/server/zod-json-schema-compat.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { McpPrincipal } from "./credential-store";
import { McpCommandError, type McpCommandContext, type McpToolDefinition } from "./types";

const outerSchema = z.object({
  cmd: z.string().trim().min(1).max(80),
  input: z.record(z.unknown()).optional(),
}).strict();

function textResult(value: unknown, isError = false): CallToolResult {
  return {
    ...(isError ? { isError: true } : {}),
    content: [{
      type: "text",
      text: typeof value === "string" ? value : JSON.stringify(value, null, 2),
    }],
  };
}

function describeTool(tool: McpToolDefinition) {
  return {
    tool: tool.name,
    description: tool.description,
    usage: { cmd: "<command>", input: {} },
    commands: Object.entries(tool.commands).map(([cmd, command]) => ({
      cmd,
      description: command.description,
      inputSchema: toJsonSchemaCompat(
        command.schema as unknown as Parameters<typeof toJsonSchemaCompat>[0],
      ),
      ...(command.confirmation ? { confirmation: command.confirmation } : {}),
    })),
  };
}

function publicError(error: unknown) {
  if (error instanceof z.ZodError) {
    return `输入无效：${error.issues.map(issue => `${issue.path.join(".") || "input"} ${issue.message}`).join("；")}`;
  }
  if (error instanceof McpCommandError) return error.message;
  if (error instanceof Error && (
    error.name === "DraftStoreError" || error.name === "BookStoreError" ||
    error.name === "UserInputError" || error.name === "FamilyStoreError" ||
    error.name === "InspirationError" || error.name === "SettingsError" ||
    error.name === "JsonChatError" || error.name === "AdminAuthError"
  )) return error.message;
  return null;
}

export async function executeMcpCommand(
  tool: McpToolDefinition,
  principal: McpPrincipal,
  rawArguments: unknown,
): Promise<CallToolResult> {
  try {
    const { cmd, input = {} } = outerSchema.parse(rawArguments);
    if (cmd === "describe") return textResult(describeTool(tool));
    const command = tool.commands[cmd];
    if (!command) throw new McpCommandError(`未知命令 ${tool.name}.${cmd}，请先调用 describe。`);
    if (command.confirmation && input.confirmation !== command.confirmation) {
      throw new McpCommandError(`该操作需要 input.confirmation = ${JSON.stringify(command.confirmation)}。`);
    }
    const parsed = command.schema.parse(input);
    const context: McpCommandContext = {
      principal,
      requireUser: () => {
        if (principal.role !== "user") throw new McpCommandError("该命令仅普通用户可用。");
        return principal.user;
      },
    };
    return textResult(await command.handler(context, parsed as never));
  } catch (error) {
    const message = publicError(error);
    if (!message) console.error(`[mcp] ${tool.name} command failed`, error);
    return textResult(message || "命令执行失败，请稍后重试。", true);
  }
}
