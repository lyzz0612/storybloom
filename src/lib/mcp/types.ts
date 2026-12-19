import type { z } from "zod";
import type { AuthenticatedUser } from "@/lib/auth/session";
import type { McpPrincipal } from "./credential-store";

export type McpCommandContext = {
  principal: McpPrincipal;
  requireUser: () => AuthenticatedUser;
};

export type McpCommandDefinition<Input = never> = {
  description: string;
  schema: z.ZodTypeAny;
  /** The exact input.confirmation value required in addition to schema validation. */
  confirmation?: string;
  handler: (context: McpCommandContext, input: Input) => unknown | Promise<unknown>;
};

export type McpToolDefinition = {
  name: string;
  title: string;
  description: string;
  commands: Record<string, McpCommandDefinition>;
};

export class McpCommandError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "McpCommandError";
  }
}

export function requireOwned<T>(value: T | null | undefined, message = "找不到该内容，或你无权访问。"): T {
  if (value == null || value === false) throw new McpCommandError(message);
  return value;
}
