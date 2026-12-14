import "server-only";

import {
  AI_TASK_INTERRUPTED_ERROR,
  finishInterruptedAiTasks,
  listInterruptedAiTasks,
} from "@/lib/ai-tasks/ai-task-store";
import { failDraftPageImage } from "@/lib/drafts/draft-store";

/**
 * Startup reconciliation for background AI work.
 *
 * The task rows say what was running; the draft says what each page shows. Both
 * are written here through the draft store, because a page's status lives in
 * the revision snapshot and patching the projection table alone would leave the
 * UI still claiming to be generating.
 */
export function recoverInterruptedAiTasks() {
  const tasks = listInterruptedAiTasks();
  for (const task of tasks) {
    if (task.kind !== "draft_illustration" || !task.pageId) continue;
    failDraftPageImage({
      userId: task.userId,
      draftId: task.targetId,
      pageId: task.pageId,
      error: AI_TASK_INTERRUPTED_ERROR,
    });
  }
  return finishInterruptedAiTasks();
}
