import { z } from "zod";
import { getTextConnection } from "@/lib/admin/ai-settings";
import { JsonChatError, requestJson } from "@/lib/ai/json-chat";
import { resolvePromptSystem, resolvePromptTimeoutMs } from "@/lib/ai/prompts";
import { draftBody, draftRequest } from "@/lib/drafts/draft-route";
import { currentRevision } from "@/lib/drafts/draft-model";
import { getDraft } from "@/lib/drafts/draft-store";
import { allowIpRequest } from "@/lib/request-rate-limit";
import {
  QUOTA_EXHAUSTED_MESSAGE,
  reserveGenerationForUser,
} from "@/lib/auth/quota";

export const maxDuration = 120;

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return draftRequest(request, async userId => {
    const { page } = await draftBody(request);
    const { id } = await params;
    const draft = getDraft(userId, id);
    if (!draft) return null;
    const { pages } = currentRevision(draft);
    if (!Number.isInteger(page) || !pages[page]) throw new SyntaxError();
    const connection = getTextConnection();
    if (!await allowIpRequest(request, { limit: 40, window: "1 h", windowMs: 3600000, prefix: "page-description", identifier: userId })) {
      throw new JsonChatError("生成画面描述过于频繁，请稍后再试。", 429);
    }
    // Every description request costs one daily generation.
    const quota = reserveGenerationForUser(userId);
    if (!quota.success) {
      throw new JsonChatError(QUOTA_EXHAUSTED_MESSAGE(quota.limit), 429);
    }
    try {
      return await requestJson({
        connection, name: "page_description", signal: request.signal,
        timeoutMs: resolvePromptTimeoutMs("page_description"),
        schema: { type: "object", required: ["description"], additionalProperties: false, properties: { description: { type: "string" } } },
        messages: [
          { role: "system", content: resolvePromptSystem("page_description") },
          { role: "user", content: JSON.stringify({ title: draft.title, style: draft.style, targetPage: page,
            characters: draft.characters.map(({ name, role, appearance }) => ({ name, role, appearance })),
            pages: pages.map(({ page, kind, text }) => ({ page, kind, text })) }) },
        ],
        validate: value => z.object({ description: z.string().trim().min(1).max(4000) }).strict().parse(value),
      });
    } catch (error) {
      await quota.release().catch(() => undefined);
      throw error;
    }
  });
}
