import "server-only";

import { randomUUID } from "node:crypto";
import { after } from "next/server";
import { getValue, setValue } from "@/lib/db/kv";
import { getAiTaskProcessId } from "@/lib/ai-tasks/ai-task-store";

/**
 * Text generation that outlives the request that started it.
 *
 * A phone that locks its screen, switches networks or leaves the tab drops the
 * HTTP request; the run must not die with it. The browser only keeps the task
 * id, the work happens in `after()`, and the next poll reads the outcome from
 * here instead of holding a connection open for a minute.
 */
export type TextTaskState<T> =
  | { status: "pending" }
  | { status: "failed"; error: string }
  | ({ status: "complete" } & T);

export type TextTaskKind =
  | "draft_board"
  | "draft_description"
  | "story_characters";

/** Long enough for a slow provider; the id is all the page has to remember. */
const PENDING_TTL_SECONDS = 20 * 60;
const FINISHED_TTL_SECONDS = 60 * 60;

export const TEXT_TASK_EXPIRED = "这条生成任务已失效，请重新生成。";
/** A run whose process no longer exists will never write a result. */
export const TEXT_TASK_INTERRUPTED = "生成期间服务已重启，请重新生成。";
const TASK_FAILED = "生成失败，请稍后重试。";

const taskKey = (kind: TextTaskKind, userId: string, taskId: string) =>
  `text-task:${kind}:${userId}:${taskId}`;

export function startTextTask<T>(
  kind: TextTaskKind,
  userId: string,
  run: () => Promise<TextTaskState<T>>,
) {
  const taskId = randomUUID();
  const key = taskKey(kind, userId, taskId);
  const processId = getAiTaskProcessId();
  setValue(key, { state: { status: "pending" }, processId }, { ttlSeconds: PENDING_TTL_SECONDS });
  // after() keeps running once the response is gone, so the run is no longer
  // tied to one browser tab or one network path.
  after(async () => {
    let state: TextTaskState<T>;
    try {
      state = await run();
    } catch (error) {
      console.error(`[text-task] ${kind}`, error);
      state = { status: "failed", error: TASK_FAILED };
    }
    setValue(key, { state, processId }, { ttlSeconds: FINISHED_TTL_SECONDS });
  });
  return taskId;
}

/** Owner-scoped: the id alone is useless to another account. */
export function readTextTask<T>(
  kind: TextTaskKind,
  userId: string,
  taskId: string | null,
): TextTaskState<T> | null {
  if (!taskId || taskId.length > 64) return null;
  const stored = getValue<{ state: TextTaskState<T>; processId: string }>(
    taskKey(kind, userId, taskId),
  );
  if (!stored) return null;
  // Still "pending" but owned by a process that is gone: nothing will ever
  // finish it, so say so instead of leaving the page polling.
  if (stored.state.status === "pending" && stored.processId !== getAiTaskProcessId()) {
    return { status: "failed", error: TEXT_TASK_INTERRUPTED };
  }
  return stored.state;
}
