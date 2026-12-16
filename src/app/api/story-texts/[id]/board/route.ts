import { randomUUID } from "node:crypto";
import { after } from "next/server";
import { z } from "zod";
import { getValue, setValue } from "@/lib/db/kv";
import { getStoryText } from "@/lib/stories/story-text-store";
import { isStoryboardPageCount } from "@/lib/storyboard-split";
import { boardConnection, boardFailure, boardInstruction, boardJson, boardRequest, generateBoard } from "@/lib/stories/board-ai";
import {
  QUOTA_EXHAUSTED_MESSAGE,
  quotaScopes,
  reserveGenerationForUser,
} from "@/lib/auth/quota";

export const maxDuration = 150;

type Context = { params: Promise<{ id: string }> };
type BoardResult = Awaited<ReturnType<typeof generateBoard>>;
type Task = {
  updatedAt: string;
  result: { status: "pending" } | { status: "failed"; error: string } | ({ status: "complete" } & BoardResult);
};
const input = z.object({ pageCount: z.number().refine(isStoryboardPageCount), instruction: boardInstruction });

export function POST(request: Request, { params }: Context) {
  return boardRequest(request, async userId => {
    const { id } = await params;
    const story = getStoryText(userId, id);
    if (!story) return boardJson({ error: "找不到该故事。" }, 404);
    const { pageCount, instruction } = input.parse(await request.json().catch(() => null));
    const connection = await boardConnection(request, userId);
    if (connection instanceof Response) return connection;
    // One charge per story text per day covers all storyboard attempts.
    const quota = reserveGenerationForUser(userId, {
      scope: quotaScopes.storyTextEditing(id),
    });
    if (!quota.success) {
      return boardJson({ error: QUOTA_EXHAUSTED_MESSAGE(quota.limit) }, 429);
    }
    const taskId = randomUUID();
    const key = `board:${userId}:${id}:${taskId}`;
    const { title, text, updatedAt } = story;
    // The short pending TTL also bounds recovery after a process interruption.
    setValue(key, { updatedAt, result: { status: "pending" } }, { ttlSeconds: 150 });
    after(async () => {
      let result: Task["result"];
      try {
        const board = await generateBoard(connection, { title, text, pageCount, instruction }, AbortSignal.timeout(125_000));
        result = { status: "complete", ...board };
      } catch (error) {
        await quota.release().catch(() => undefined);
        result = { status: "failed", error: boardFailure(error) };
      }
      if (getStoryText(userId, id)?.updatedAt === updatedAt) {
        setValue(key, { updatedAt, result }, { ttlSeconds: 3600 });
      }
    });
    return boardJson({ taskId });
  });
}

export function GET(request: Request, { params }: Context) {
  return boardRequest(request, async userId => {
    const { id } = await params;
    const taskId = new URL(request.url).searchParams.get("task");
    const story = getStoryText(userId, id);
    if (!story || !taskId || !z.string().uuid().safeParse(taskId).success) return boardJson({ error: "找不到该任务。" }, 404);
    const task = getValue<Task>(`board:${userId}:${id}:${taskId}`);
    if (!task?.result || task.updatedAt !== story.updatedAt) {
      return boardJson({ status: "failed", error: "任务已过期或故事已修改，请重新生成分镜。" });
    }
    return boardJson(task.result);
  });
}
