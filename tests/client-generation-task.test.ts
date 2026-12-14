import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createActiveGenerationTask,
  getGenerationTaskIdFromSearch,
  resolveGenerationTaskRecovery,
} from "@/lib/client-generation-task";
import {
  clearCreationTask, readCreationTask, saveCreationTask, stageInspiration, takeInspiration,
} from "@/features/create/session";

const task = { taskId: "active-task-123", storyId: "story_123", kind: "board" } as const;
const inspiration = {
  id: "private-inspiration", childKey: "private-child", childName: "小满", statement: "第一次骑车",
  occurredOn: "2026-12-12", note: "私密笔记", facts: "三米", allowedImaginations: "树叶在鼓掌",
  photos: [{ id: "photo", name: "bike.webp", url: "/api/media/private" }],
  readingStage: null, createdAt: "2026-12-12", updatedAt: "2026-12-12",
};

describe("generation task recovery", () => {
  it("accepts a valid ID without attaching private fields from the input", () => {
    const input = { taskId: task.taskId, reviewBeforeIllustrations: false, inspiration };
    expect(createActiveGenerationTask(input)).toEqual({ taskId: task.taskId, reviewBeforeIllustrations: false });
    expect(createActiveGenerationTask({ ...input, taskId: "bad value" })).toBeNull();
  });

  it("accepts only a single well-formed URL task", () => {
    expect(getGenerationTaskIdFromSearch("/create?mode=minimal&task=task-123456789#book")).toBe("task-123456789");
    expect(getGenerationTaskIdFromSearch("?task=active-task-123&task=other-task-123")).toBeNull();
    expect(getGenerationTaskIdFromSearch("?task=short")).toBeNull();
  });

  it("uses a URL task first and always requires server verification", () => {
    const active = createActiveGenerationTask({ taskId: task.taskId, reviewBeforeIllustrations: true });
    expect(resolveGenerationTaskRecovery("?task=url-task-12345", active)).toEqual({
      taskId: "url-task-12345", source: "url", reviewBeforeIllustrations: false, requiresServerVerification: true,
    });
    expect(resolveGenerationTaskRecovery("", active)).toEqual({
      taskId: task.taskId, source: "active-record", reviewBeforeIllustrations: false, requiresServerVerification: true,
    });
    expect(resolveGenerationTaskRecovery("", null)).toBeNull();
  });
});

describe("creation session", () => {
  let raw: string | null;
  beforeEach(() => {
    raw = null;
    vi.stubGlobal("window", {});
    vi.stubGlobal("sessionStorage", {
      getItem: () => raw,
      setItem: (_key: string, value: string) => { raw = value; },
      removeItem: () => { raw = null; },
    });
  });
  afterEach(() => {
    stageInspiration(null);
    clearCreationTask();
    vi.unstubAllGlobals();
  });

  it("uses inspiration only once and saves only the task pointer", () => {
    stageInspiration(inspiration);
    expect(raw).toBeNull();
    const input = { ...task, inspiration, text: "正文" };
    saveCreationTask(input);
    expect(JSON.parse(raw!)).toEqual(task);
    expect(readCreationTask()).toEqual(task);
    expect(takeInspiration()).toEqual(inspiration);
    expect(takeInspiration()).toBeNull();
  });

  it("discards the reference when directly creating a story", () => {
    stageInspiration(inspiration);
    stageInspiration(null);
    expect(takeInspiration()).toBeNull();
    expect(raw).toBeNull();
  });

  it("does not clear a newer task when an older response arrives late", () => {
    saveCreationTask(task);
    clearCreationTask("older-task-123");
    expect(readCreationTask()).toEqual(task);
    clearCreationTask(task.taskId);
    expect(readCreationTask()).toBeNull();
  });

  it("rejects malformed task IDs, invalid story paths, and unknown kinds", () => {
    for (const bad of [{ taskId: "bad id" }, { storyId: "../private" }, { kind: "unrecognized" }]) {
      raw = JSON.stringify({ ...task, ...bad });
      expect(readCreationTask()).toBeNull();
    }
    raw = "{not-json";
    expect(readCreationTask()).toBeNull();
  });

  it("keeps task recovery in memory when session storage is disabled", () => {
    const unavailable = () => { throw new Error("storage disabled"); };
    vi.stubGlobal("sessionStorage", { getItem: unavailable, setItem: unavailable, removeItem: unavailable });
    saveCreationTask(task);
    expect(readCreationTask()).toEqual(task);
    clearCreationTask(task.taskId);
    expect(readCreationTask()).toBeNull();
  });
});
