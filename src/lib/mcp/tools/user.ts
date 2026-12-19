import type { McpToolDefinition } from "../types";
import { draftTool } from "./draft";
import { accountTool, bookTool, characterTool, creationTool } from "./user-content";

export const userMcpTools: McpToolDefinition[] = [
  accountTool,
  creationTool,
  draftTool,
  bookTool,
  characterTool,
];
