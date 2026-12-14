import { contentRequest } from "@/lib/client-content";
import { validBoard, type GeneratedBoard } from "@/lib/drafts/draft-model";
import { requestStoryGeneration, requestStoryGenerationTask } from "@/lib/client-story-generation";
import type { Inspiration } from "@/lib/inspirations/inspiration-model";
import type { TextGenerationTaskResponse } from "@/lib/text-generation-task";
import { STORY_TEXT_TITLE_MAX_LENGTH } from "@/lib/stories/story-text-model";

export type EditorTask = { taskId: string; storyId: string; kind: "story" | "board" };

export function storyPrompt(idea: Inspiration) {
  return {
    generationRequestMode: "async", reviewBeforeIllustrations: true,
    childName: idea.childName.slice(0, 20), ageGroup: idea.readingStage ?? "4-5",
    language: "zh", theme: "custom", style: "watercolor",
    customTheme: idea.statement.slice(0, 100),
    otherDetails: [idea.occurredOn, idea.statement.slice(100), idea.note].filter(Boolean).join(" · ").slice(0, 200),
    parentFacts: (idea.facts || idea.statement).slice(0, 300),
    allowedImaginations: idea.allowedImaginations.slice(0, 300),
    storyTreatment: idea.allowedImaginations ? "warm-imagination" : "documentary",
  };
}

async function readTask(response: Response): Promise<TextGenerationTaskResponse> {
  const body = await response.json();
  if (!response.ok || !body.taskId) throw new Error(body.error || "故事生成失败，请重试。");
  return body;
}

export async function startStory(idea: Inspiration) {
  return readTask(await requestStoryGeneration({ payload: storyPrompt(idea) }));
}

const boardPath = (id: string) => `story-texts/${encodeURIComponent(id)}/board`;

export function startBoard(id: string, pageCount: number, instruction = "") {
  return contentRequest<{ taskId: string }>(boardPath(id), "POST", { pageCount, instruction: instruction.trim() });
}

export async function queryTask({ kind, storyId, taskId }: EditorTask) {
  if (kind === "board") {
    const result = await contentRequest<Partial<GeneratedBoard> & { status: string; error?: string }>(
      `${boardPath(storyId)}?task=${encodeURIComponent(taskId)}`,
    );
    if (result.status === "pending") return null;
    if (result.status !== "complete" || !result.pages?.length || !validBoard(result, result.pages.length)) {
      throw new Error(result.error || "AI 返回的分镜或画面描述不完整，请重试。");
    }
    const { pages, descriptions, coverDescription, backDescription } = result;
    return { kind, pages, descriptions, coverDescription, backDescription } as const;
  }
  const task = await readTask(await requestStoryGenerationTask({ taskId }));
  if (task.status === "generating_text") return null;
  if (!task.result?.pages.length || task.status === "failed") throw new Error(task.error || "没有生成正文，请重试。");
  const title = task.result.coverTitle.slice(0, STORY_TEXT_TITLE_MAX_LENGTH);
  const text = task.result.pages.map(page => page.zhText || page.enText).filter(Boolean).join("\n\n");
  if (!text.trim()) throw new Error("故事正文为空，请重试。");
  return { kind, title, text } as const;
}
