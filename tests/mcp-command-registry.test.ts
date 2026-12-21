import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { executeMcpCommand } from "@/lib/mcp/command-registry";
import type { McpPrincipal } from "@/lib/mcp/credential-store";
import type { McpToolDefinition } from "@/lib/mcp/types";

const principal: McpPrincipal = {
  role: "user",
  user: { id: "user-1", username: "mama", displayName: null, dailyLimit: null },
};

function payload(result: Awaited<ReturnType<typeof executeMcpCommand>>) {
  const text = result.content[0];
  if (text?.type !== "text") throw new Error("missing text result");
  return text.text;
}

describe("MCP command registry", () => {
  it("describes cmd schemas and enforces dangerous confirmation before the handler", async () => {
    const handler = vi.fn((_, input: { value: string }) => ({ saved: input.value }));
    const tool: McpToolDefinition = {
      name: "sample",
      title: "Sample",
      description: "registry test",
      commands: {
        save: {
          description: "save a value",
          schema: z.object({ value: z.string(), confirmation: z.literal("SAVE") }).strict(),
          confirmation: "SAVE",
          handler,
        },
      },
    };

    const description = JSON.parse(payload(await executeMcpCommand(tool, principal, { cmd: "describe" })));
    expect(description.commands).toHaveLength(1);
    expect(description.commands[0]).toMatchObject({ cmd: "save", confirmation: "SAVE" });
    expect(description.commands[0].inputSchema.properties.value).toBeDefined();

    const rejected = await executeMcpCommand(tool, principal, {
      cmd: "save",
      input: { value: "x", confirmation: "WRONG" },
    });
    expect(rejected.isError).toBe(true);
    expect(handler).not.toHaveBeenCalled();

    const accepted = await executeMcpCommand(tool, principal, {
      cmd: "save",
      input: { value: "x", confirmation: "SAVE" },
    });
    expect(JSON.parse(payload(accepted))).toEqual({ saved: "x" });
    expect(handler).toHaveBeenCalledOnce();
  });

  it("rejects unknown commands and role-inappropriate user contexts", async () => {
    const tool: McpToolDefinition = {
      name: "sample",
      title: "Sample",
      description: "registry test",
      commands: {
        me: {
          description: "current user",
          schema: z.object({}).strict(),
          handler: context => ({ id: context.requireUser().id }),
        },
      },
    };
    expect((await executeMcpCommand(tool, principal, { cmd: "missing" })).isError).toBe(true);
    expect((await executeMcpCommand(tool, { role: "admin" }, { cmd: "me" })).isError).toBe(true);
  });
});
