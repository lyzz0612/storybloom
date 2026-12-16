import "server-only";

import { randomUUID } from "node:crypto";
import { getDatabase, nowIso, withTransaction } from "@/lib/db/sqlite";

/**
 * Background AI task rows.
 *
 * The deployment is a single container with a single SQLite writer, so a task is
 * a row, not a queue entry: whoever created it runs it inside `after()`. The row
 * exists so that (a) a second page can find the running task instead of starting
 * another one and (b) the next process can tell that a run was interrupted.
 */
export type AiTaskKind = "draft_illustration" | "draft_board";
export type AiTaskStatus =
  | "queued"
  | "running"
  | "complete"
  | "failed"
  | "cancelled";

export interface AiTaskRecord {
  id: string;
  userId: string;
  kind: AiTaskKind;
  /** Draft id today; the column is generic so another owner can reuse it. */
  targetId: string;
  pageId: string | null;
  status: AiTaskStatus;
  processId: string;
  payload: string;
  promptHash: string | null;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export const AI_TASK_INTERRUPTED_ERROR = "服务进程已中断，请重试本页。";
const FINISHED_TASK_TTL_DAYS = 7;

/**
 * Lives for the whole process. A task whose `process_id` differs from this one
 * was left behind by a process that no longer exists.
 *
 * Kept on `globalThis` so a dev-mode module reload in the same Node process
 * keeps the same identity and cannot sweep its own running work.
 */
const processIdScope = globalThis as { __storybloomAiProcessId?: string };
const PROCESS_ID =
  processIdScope.__storybloomAiProcessId ??
  (processIdScope.__storybloomAiProcessId = randomUUID());

export function getAiTaskProcessId() {
  return PROCESS_ID;
}

type Row = {
  id: string;
  user_id: string;
  kind: AiTaskKind;
  target_id: string;
  page_id: string | null;
  status: AiTaskStatus;
  process_id: string;
  payload: string;
  prompt_hash: string | null;
  error: string | null;
  started_at: string;
  finished_at: string | null;
};

function hydrate(row: Row): AiTaskRecord {
  return {
    id: row.id,
    userId: row.user_id,
    kind: row.kind,
    targetId: row.target_id,
    pageId: row.page_id,
    status: row.status,
    processId: row.process_id,
    payload: row.payload,
    promptHash: row.prompt_hash,
    error: row.error,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  };
}

const selectTask = `SELECT id, user_id, kind, target_id, page_id, status, process_id,
  payload, prompt_hash, error, started_at, finished_at FROM ai_tasks`;

export function createAiTask(input: {
  userId: string;
  kind: AiTaskKind;
  targetId: string;
  pageId?: string | null;
  payload: unknown;
  promptHash?: string | null;
}): AiTaskRecord {
  const id = randomUUID();
  const startedAt = nowIso();
  getDatabase()
    .prepare(
      `INSERT INTO ai_tasks (id, user_id, kind, target_id, page_id, status, process_id,
        payload, prompt_hash, error, started_at, finished_at)
       VALUES (?, ?, ?, ?, ?, 'queued', ?, ?, ?, NULL, ?, NULL)`,
    )
    .run(
      id,
      input.userId,
      input.kind,
      input.targetId,
      input.pageId ?? null,
      PROCESS_ID,
      JSON.stringify(input.payload),
      input.promptHash ?? null,
      startedAt,
    );
  return {
    id,
    userId: input.userId,
    kind: input.kind,
    targetId: input.targetId,
    pageId: input.pageId ?? null,
    status: "queued",
    processId: PROCESS_ID,
    payload: JSON.stringify(input.payload),
    promptHash: input.promptHash ?? null,
    error: null,
    startedAt,
    finishedAt: null,
  };
}

export function getAiTask(userId: string, id: string) {
  const row = getDatabase()
    .prepare(`${selectTask} WHERE id = ? AND user_id = ?`)
    .get(id, userId) as Row | undefined;
  return row ? hydrate(row) : null;
}

/** The task another page must reuse instead of starting a second run. */
export function findActiveAiTask(input: {
  userId: string;
  kind: AiTaskKind;
  targetId: string;
  pageId?: string | null;
}) {
  const row = getDatabase()
    .prepare(
      `${selectTask} WHERE user_id = ? AND kind = ? AND target_id = ?
         AND (page_id IS ? OR page_id = ?) AND status IN ('queued','running')
       ORDER BY started_at DESC LIMIT 1`,
    )
    .get(
      input.userId,
      input.kind,
      input.targetId,
      input.pageId ?? null,
      input.pageId ?? null,
    ) as Row | undefined;
  return row ? hydrate(row) : null;
}

export function markAiTaskRunning(id: string) {
  return (
    getDatabase()
      .prepare(
        `UPDATE ai_tasks SET status = 'running'
          WHERE id = ? AND status = 'queued' AND process_id = ?`,
      )
      .run(id, PROCESS_ID).changes > 0
  );
}

export function finishAiTask(
  id: string,
  status: Extract<AiTaskStatus, "complete" | "failed" | "cancelled">,
  error?: string,
) {
  getDatabase()
    .prepare(
      `UPDATE ai_tasks SET status = ?, error = ?, finished_at = ?
        WHERE id = ? AND status IN ('queued','running')`,
    )
    .run(status, error ?? null, nowIso(), id);
}

/**
 * Active rows of one owner. The caller compares them with the content it just
 * wrote, because only it knows which pages actually moved on.
 */
export function listActiveAiTasks(targetId: string) {
  const rows = getDatabase()
    .prepare(
      `${selectTask} WHERE target_id = ? AND status IN ('queued','running')
        ORDER BY started_at`,
    )
    .all(targetId) as Row[];
  return rows.map(hydrate);
}

/** Retires one row; a task that already finished keeps its outcome. */
export function cancelAiTask(id: string, error: string) {
  return (
    getDatabase()
      .prepare(
        `UPDATE ai_tasks SET status = 'cancelled', error = ?, finished_at = ?
          WHERE id = ? AND status IN ('queued','running')`,
      )
      .run(error, nowIso(), id).changes > 0
  );
}

/** Work left behind by a process that no longer exists. */
export function listInterruptedAiTasks() {
  const rows = getDatabase()
    .prepare(
      `${selectTask} WHERE status IN ('queued','running') AND process_id <> ?
        ORDER BY started_at`,
    )
    .all(PROCESS_ID) as Row[];
  return rows.map(hydrate);
}

/**
 * Called once at process start, after the pages those tasks owned have been
 * failed: the task row stops claiming to be running so nothing waits on it.
 */
export function finishInterruptedAiTasks() {
  return withTransaction((db) =>
    db
      .prepare(
        `UPDATE ai_tasks SET status = 'failed', error = ?, finished_at = ?
          WHERE status IN ('queued','running') AND process_id <> ?`,
      )
      .run(AI_TASK_INTERRUPTED_ERROR, nowIso(), PROCESS_ID).changes,
  );
}

/** Finished rows are diagnostics, not history; keep a week. */
export function pruneFinishedAiTasks(now = Date.now()) {
  const cutoff = new Date(
    now - FINISHED_TASK_TTL_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();
  return getDatabase()
    .prepare(
      `DELETE FROM ai_tasks
        WHERE status IN ('complete','failed','cancelled') AND finished_at IS NOT NULL
          AND finished_at < ?`,
    )
    .run(cutoff).changes;
}
