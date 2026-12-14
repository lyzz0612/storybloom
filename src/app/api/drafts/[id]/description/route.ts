import { z } from "zod";
import { getTextConnection } from "@/lib/admin/ai-settings";
import { JsonChatError, requestJson } from "@/lib/ai/json-chat";
import { draftBody, draftRequest } from "@/lib/drafts/draft-route";
import { currentRevision } from "@/lib/drafts/draft-model";
import { getDraft } from "@/lib/drafts/draft-store";
import { allowIpRequest } from "@/lib/request-rate-limit";

export const maxDuration = 120;

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return draftRequest(request, async userId => {
    const { page } = await draftBody(request);
    const draft = getDraft(userId, (await params).id);
    if (!draft) return null;
    const { pages } = currentRevision(draft);
    if (!Number.isInteger(page) || !pages[page]) throw new SyntaxError();
    const connection = getTextConnection();
    if (!await allowIpRequest(request, { limit: 40, window: "1 h", windowMs: 3600000, prefix: "page-description", identifier: userId })) {
      throw new JsonChatError("生成画面描述过于频繁，请稍后再试。", 429);
    }
    return requestJson({
      connection, name: "page_description", signal: request.signal,
      schema: { type: "object", required: ["description"], additionalProperties: false, properties: { description: { type: "string" } } },
      messages: [
        { role: "system", content: "你是儿童绘本分镜师。只为指定页写一条 60 至 160 字的中文插画描述，包含主体外观、动作、环境、构图、光色；保持跨页连贯，不要复述正文或在画中嵌入文字。封面概括主题，封底以余韵收束。" },
        { role: "user", content: JSON.stringify({ title: draft.title, style: draft.style, targetPage: page,
          characters: draft.characters.map(({ name, role, appearance }) => ({ name, role, appearance })),
          pages: pages.map(({ page, kind, text }) => ({ page, kind, text })) }) },
      ],
      validate: value => z.object({ description: z.string().trim().min(1).max(4000) }).strict().parse(value),
    });
  });
}
