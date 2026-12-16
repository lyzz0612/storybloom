import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDatabase, getDatabase } from "@/lib/db/sqlite";
import {
  cancelAiTask,
  createAiTask,
  finishAiTask,
  findActiveAiTask,
  getAiTask,
  listActiveAiTasks,
  markAiTaskRunning,
  pruneFinishedAiTasks,
} from "@/lib/ai-tasks/ai-task-store";
import { AI_TASK_INTERRUPTED_ERROR } from "@/lib/ai-tasks/ai-task-store";
import { recoverInterruptedAiTasks } from "@/lib/ai-tasks/interrupted-recovery";
import { beginDraftPageGeneration, createDraft, getDraft } from "@/lib/drafts/draft-store";
import { currentRevision } from "@/lib/drafts/draft-model";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "storybloom-ai-tasks-"));
  vi.stubEnv("STORYBLOOM_DATA_DIR", root);
  vi.stubEnv("STORYBLOOM_DB_PATH", path.join(root, "test.sqlite"));
  vi.stubEnv("STORYBLOOM_MEDIA_DIR", path.join(root, "media"));
});

afterEach(async () => {
  closeDatabase();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

function seedPage() {
  const draft = createDraft("alice", { title: "月亮", innerTexts: ["月亮"] })!;
  const page = currentRevision(draft).pages[1];
  return { draftId: draft.id, pageId: page.id };
}

function startTask(userId = "alice") {
  const { draftId, pageId } = seedPage();
  const task = createAiTask({
    userId,
    kind: "draft_illustration",
    targetId: draftId,
    pageId,
    payload: { draftId, page: 1 },
    promptHash: "hash",
  });
  beginDraftPageGeneration({ userId, draftId, pageId, jobId: task.id });
  return { task, draftId, pageId };
}

describe("ai task store", () => {
  it("finds the live task a second tab must reuse", () => {
    const { task, draftId, pageId } = startTask();
    const found = findActiveAiTask({
      userId: "alice",
      kind: "draft_illustration",
      targetId: draftId,
      pageId,
    });
    expect(found?.id).toBe(task.id);
    // Another owner never sees it.
    expect(
      findActiveAiTask({ userId: "bob", kind: "draft_illustration", targetId: draftId, pageId }),
    ).toBeNull();
    expect(getAiTask("bob", task.id)).toBeNull();
  });

  it("refuses a second live attempt on the same page", () => {
    const { task, draftId, pageId } = startTask();
    expect(() =>
      createAiTask({
        userId: "alice",
        kind: "draft_illustration",
        targetId: draftId,
        pageId,
        payload: {},
      }),
    ).toThrow();
    finishAiTask(task.id, "complete");
    // Once finished the page may be redrawn.
    expect(() =>
      createAiTask({
        userId: "alice",
        kind: "draft_illustration",
        targetId: draftId,
        pageId,
        payload: {},
      }),
    ).not.toThrow();
  });

  it("only the owning process may start a queued task", () => {
    const { task } = startTask();
    expect(markAiTaskRunning(task.id)).toBe(true);
    expect(markAiTaskRunning(task.id)).toBe(false);
  });

  it("sweeps tasks a dead process left behind and fails their pages", () => {
    const { task, draftId, pageId } = startTask();
    const alive = createAiTask({ userId: "alice", kind: "draft_board", targetId: draftId, payload: {} });
    getDatabase().prepare("UPDATE ai_tasks SET process_id = 'dead-process' WHERE id = ?").run(task.id);

    expect(recoverInterruptedAiTasks()).toBe(1);

    const swept = getAiTask("alice", task.id)!;
    expect(swept.status).toBe("failed");
    expect(swept.error).toBe(AI_TASK_INTERRUPTED_ERROR);
    expect(getAiTask("alice", alive.id)!.status).toBe("queued");

    const page = currentRevision(getDraft("alice", draftId)!).pages.find((p) => p.id === pageId)!;
    expect(page.imageStatus).toBe("failed");
    expect(page.imageError).toBe(AI_TASK_INTERRUPTED_ERROR);
    expect(page.imageJobId).toBeUndefined();
  });

  it("cancels one task at a time and prunes old finished rows", () => {
    const { task, draftId } = startTask();
    expect(listActiveAiTasks(draftId).map((row) => row.id)).toEqual([task.id]);
    expect(cancelAiTask(task.id, "已取消")).toBe(true);
    expect(getAiTask("alice", task.id)!.status).toBe("cancelled");
    expect(listActiveAiTasks(draftId)).toEqual([]);
    expect(cancelAiTask(task.id, "已取消")).toBe(false);

    getDatabase()
      .prepare("UPDATE ai_tasks SET finished_at = '2000-01-01T00:00:00.000Z' WHERE id = ?")
      .run(task.id);
    expect(pruneFinishedAiTasks()).toBe(1);
    expect(getAiTask("alice", task.id)).toBeNull();
  });
});
