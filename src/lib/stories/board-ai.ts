import "server-only";

import { z } from "zod";
import { getTextConnection } from "@/lib/admin/ai-settings";
import { resolvePromptSystem, resolvePromptTimeoutMs } from "@/lib/ai/prompts";
import { JsonChatError, requestJson, type JsonConnection } from "@/lib/ai/json-chat";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { allowIpRequest } from "@/lib/request-rate-limit";

type BoardSource = {
  title: string;
  pageCount: number;
  instruction: string;
} & ({ text: string } | { pages: { text: string; description: string; kind: string }[] });

export const boardInstruction = z.string().trim().max(1000).default("");

export function generateBoard(connection: JsonConnection, source: BoardSource, signal?: AbortSignal) {
  const { pageCount } = source;
  const promptId = "pages" in source ? "draft_board" : "storybook_board";
  const text = z.string().trim().min(1).max(4000);
  const result = z.object({
    pages: z.array(text).length(pageCount),
    descriptions: z.array(text).length(pageCount),
    coverDescription: text,
    backDescription: text,
  }).strict();
  const strings = { type: "array", minItems: pageCount, maxItems: pageCount, items: { type: "string" } };
  return requestJson({
    connection, signal, name: promptId, timeoutMs: resolvePromptTimeoutMs(promptId),
    schema: {
      type: "object", additionalProperties: false,
      required: ["pages", "descriptions", "coverDescription", "backDescription"],
      properties: { pages: strings, descriptions: strings, coverDescription: { type: "string" }, backDescription: { type: "string" } },
    },
    messages: [
      { role: "system", content: resolvePromptSystem(
        promptId,
        { pageCount: String(pageCount) },
      ) },
      { role: "user", content: JSON.stringify(source) },
    ],
    validate: value => result.parse(value),
  });
}

export const boardJson = (value: unknown, status = 200) => Response.json(value, {
  status, headers: { "Cache-Control": "private, no-store" },
});

export function boardFailure(error: unknown) {
  return error instanceof JsonChatError ? error.message : "分镜生成失败，请稍后重试。";
}

export async function boardRequest(request: Request, action: (userId: string) => Promise<Response>) {
  try {
    const user = await getAuthenticatedUser(request);
    if (!user) return boardJson({ error: "请先登录后再生成分镜。" }, 401);
    return await action(user.id);
  } catch (error) {
    if (error instanceof z.ZodError) return boardJson({ error: "请检查页数、页面内容和分镜要求。" }, 400);
    return boardJson({ error: boardFailure(error) }, error instanceof JsonChatError ? error.status : 500);
  }
}

export async function boardConnection(request: Request, userId: string) {
  const connection = getTextConnection();
  const allowed = await allowIpRequest(request, { limit: 40, window: "1 h", windowMs: 3_600_000, prefix: "ai-board", identifier: userId });
  return allowed ? connection : boardJson({ error: "分镜生成过于频繁，请稍后重试。" }, 429);
}
