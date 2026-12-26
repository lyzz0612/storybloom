import { z } from "zod";
import { getTextConnection } from "@/lib/admin/ai-settings";
import { JsonChatError, requestJson } from "@/lib/ai/json-chat";
import { resolvePromptSystem } from "@/lib/ai/prompts";
import {
  readTextTask,
  startTextTask,
  TEXT_TASK_EXPIRED,
} from "@/lib/ai-tasks/text-task";
import { draftBody, draftRequest } from "@/lib/drafts/draft-route";
import { currentRevision } from "@/lib/drafts/draft-model";
import { getDraft } from "@/lib/drafts/draft-store";
import {
  QUOTA_EXHAUSTED_MESSAGE,
  reserveGenerationForUser,
} from "@/lib/auth/quota";

export const maxDuration = 120;

const FAILED = "画面描述生成失败，请稍后重试。";
type DescriptionResult = { description: string };

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return draftRequest(request, async userId => {
    const { page } = await draftBody(request);
    const { id } = await params;
    const draft = getDraft(userId, id);
    if (!draft) return null;
    const { pages } = currentRevision(draft);
    if (!Number.isInteger(page) || !pages[page]) throw new SyntaxError();
    const connection = getTextConnection();
    // Every description request costs one daily generation.
    const quota = reserveGenerationForUser(userId);
    if (!quota.success) {
      throw new JsonChatError(QUOTA_EXHAUSTED_MESSAGE(quota.limit), 429);
    }
    const title = draft.title;
    const style = draft.style;
    const characters = draft.characters.map(({ name, role, appearance }) => ({ name, role, appearance }));
    const outline = pages.map(({ page: number, kind, text }) => ({ page: number, kind, text }));
    const taskId = startTextTask<DescriptionResult>("draft_description", userId, async () => {
      try {
        const result = await requestJson({
          connection, name: "page_description",
          schema: { type: "object", required: ["description"], additionalProperties: false, properties: { description: { type: "string" } } },
          messages: [
            { role: "system", content: resolvePromptSystem("page_description") },
            { role: "user", content: JSON.stringify({ title, style, targetPage: page, characters, pages: outline }) },
          ],
          validate: value => z.object({ description: z.string().trim().min(1).max(4000) }).strict().parse(value),
        });
        return { status: "complete", description: result.description };
      } catch (error) {
        await quota.release().catch(() => undefined);
        return { status: "failed", error: error instanceof JsonChatError ? error.message : FAILED };
      }
    });
    return { taskId, status: "pending" };
  });
}

/** The page polls this instead of waiting on the POST connection. */
export function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return draftRequest(request, async userId => {
    const { id } = await params;
    if (!getDraft(userId, id)) return null;
    const taskId = new URL(request.url).searchParams.get("taskId");
    const state = readTextTask<DescriptionResult>("draft_description", userId, taskId);
    if (!state) throw new JsonChatError(TEXT_TASK_EXPIRED, 410);
    return state;
  });
}
