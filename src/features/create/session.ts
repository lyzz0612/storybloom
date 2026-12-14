import type { Inspiration } from "@/lib/inspirations/inspiration-model";
import { createActiveGenerationTask, resolveGenerationTaskRecovery } from "@/lib/client-generation-task";

export type CreationTask = { taskId: string; storyId: string; kind: "story" | "board" };
const key = "storybloom.creation.pointer";
let reference: Inspiration | null = null;
let active: CreationTask | null = null;

export function stageInspiration(value: Inspiration | null) { reference = value; }
export function takeInspiration() {
  const current = reference;
  reference = null;
  return current;
}

export function readCreationTask(): CreationTask | null {
  if (typeof window === "undefined") return null;
  try {
    const value = JSON.parse(sessionStorage.getItem(key) || "null");
    if (!value || !["story", "board"].includes(value.kind) || typeof value.storyId !== "string" ||
      !/^[\w-]{1,128}$/.test(value.storyId)) return null;
    const recovery = resolveGenerationTaskRecovery("", createActiveGenerationTask({ taskId: value.taskId, reviewBeforeIllustrations: false }));
    return recovery && { taskId: recovery.taskId, storyId: value.storyId, kind: value.kind };
  } catch { return active; }
}

export function saveCreationTask({ taskId, storyId, kind }: CreationTask) {
  active = { taskId, storyId, kind };
  try { sessionStorage.setItem(key, JSON.stringify(active)); } catch { /* tab memory still works */ }
}

export function clearCreationTask(taskId?: string) {
  if (taskId && readCreationTask()?.taskId !== taskId) return;
  active = null;
  try { sessionStorage.removeItem(key); } catch { /* storage disabled */ }
}
