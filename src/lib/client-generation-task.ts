// A task ID is only a pointer. Its result and ownership must be verified by
// the server. Never persist the reference inspiration or generated text here.
export const TASK_QUERY_KEY = "task";
const TASK_ID_PATTERN = /^[A-Za-z0-9_-]{12,80}$/;

type TaskSearchInput = string | URL | URLSearchParams;
type ActiveGenerationTask = { taskId: string; reviewBeforeIllustrations: boolean };

function normalizeTaskId(value: unknown) {
  if (typeof value !== "string") return null;
  const id = value.trim();
  return TASK_ID_PATTERN.test(id) ? id : null;
}

export function createActiveGenerationTask(input: ActiveGenerationTask): ActiveGenerationTask | null {
  const taskId = normalizeTaskId(input.taskId);
  if (!taskId || typeof input.reviewBeforeIllustrations !== "boolean") return null;
  return { taskId, reviewBeforeIllustrations: input.reviewBeforeIllustrations };
}

function getTaskSearchParams(input: TaskSearchInput) {
  if (input instanceof URL) return new URLSearchParams(input.search);
  if (input instanceof URLSearchParams) return new URLSearchParams(input);
  const questionMark = input.indexOf("?");
  const raw = questionMark >= 0 ? input.slice(questionMark + 1) : input;
  return new URLSearchParams(raw.split("#", 1)[0]);
}

export function getGenerationTaskIdFromSearch(input: TaskSearchInput) {
  const ids = getTaskSearchParams(input).getAll(TASK_QUERY_KEY);
  return ids.length === 1 ? normalizeTaskId(ids[0]) : null;
}

export function resolveGenerationTaskRecovery(search: TaskSearchInput, activeTask: ActiveGenerationTask | null) {
  const fromUrl = getGenerationTaskIdFromSearch(search);
  const taskId = fromUrl ?? normalizeTaskId(activeTask?.taskId);
  if (!taskId) return null;
  return {
    taskId,
    source: fromUrl ? "url" : "active-record",
    reviewBeforeIllustrations: false,
    requiresServerVerification: true,
  } as const;
}
