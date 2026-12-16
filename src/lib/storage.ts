import crypto from "node:crypto";

import {
  TEXT_GENERATION_TASK_TTL_SECONDS,
  type TextGenerationTask,
} from "@/lib/text-generation-task";
import { getDatabase, withTransaction } from "@/lib/db/sqlite";
import { logGenerationEvent } from "@/lib/generation-observability";
import type { GeneratedStory } from "@/types";

type RateLimitReservation = {
  success: boolean;
  remaining: number;
  release: () => Promise<void>;
};

type CachedCharacterReference = {
  contentType: string;
  base64: string;
  createdAt: string;
  expiresAt: number;
};

const CHINA_TIME_OFFSET_MS = 8 * 60 * 60 * 1000;
const CHARACTER_REFERENCE_TTL_SECONDS = 24 * 60 * 60;
const STORY_CACHE_TTL_SECONDS = 24 * 60 * 60;
const STORY_ID_PATTERN = /^[A-Za-z0-9_-]{1,80}$/;
const MAX_STORY_MUTATION_ATTEMPTS = 8;
const MAX_TEXT_TASK_MUTATION_ATTEMPTS = 8;
const PAYLOAD_WARN_BYTES = 4 * 1024 * 1024;
const PAYLOAD_LIMIT_BYTES = 8 * 1024 * 1024;

export type StorageDurability = "shared" | "local-file" | "memory";

export type StorageCapabilities = {
  durability: StorageDurability;
  redisConfigured: boolean;
  shared: boolean;
  localFile: boolean;
  memory: boolean;
  reason?: string;
};

export type StoryMutationDecision<T> = {
  /** Omit to return a result from the atomic read without writing. */
  nextStory?: GeneratedStory;
  value: T;
};

export type StoryMutationOutcome<T> = {
  story: GeneratedStory;
  value: T;
  updated: boolean;
};

export type TextGenerationTaskMutationDecision<T> = {
  /** Omit to return a result from the atomic read without writing. */
  nextTask?: TextGenerationTask;
  value: T;
};

export type TextGenerationTaskMutationOutcome<T> = {
  task: TextGenerationTask;
  value: T;
  updated: boolean;
};

export type TextGenerationTaskMutationOptions = {
  /**
   * Requires the currently published Story and task to belong to the same
   * durable attempt before committing the task transition.
   */
  publishStoryFence?: {
    storyId: string;
    durableJobId: string;
    durableJobAttempt: number;
  };
};

export class DurableStorageUnavailableError extends Error {
  readonly code = "STORAGE_NOT_DURABLE";

  constructor(reason?: string) {
    super(
      reason
        ? `Durable storage is unavailable (${reason}).`
        : "Durable storage is not configured.",
    );
    this.name = "DurableStorageUnavailableError";
  }
}

export class SharedRedisPayloadTooLargeError extends Error {
  readonly code = "REDIS_PAYLOAD_TOO_LARGE";
  readonly errorClass = "storage_unavailable" as const;

  constructor(kind: "story" | "character_reference") {
    super(`Shared story ${kind} payload exceeds the safe size limit.`);
    this.name = "SharedRedisPayloadTooLargeError";
  }
}

function currentSeconds() {
  return Math.floor(Date.now() / 1000);
}

function expiresAtFor(ttlSeconds: number) {
  return currentSeconds() + Math.max(1, Math.floor(ttlSeconds));
}

function guardPayloadSize(input: {
  kind: "story" | "character_reference";
  operation: string;
  value: unknown;
  storyId?: string;
}) {
  const serialized = JSON.stringify(input.value);
  const payloadBytes = Buffer.byteLength(serialized, "utf8");
  if (payloadBytes >= PAYLOAD_WARN_BYTES) {
    const rejected = payloadBytes > PAYLOAD_LIMIT_BYTES;
    logGenerationEvent(
      {
        operation: input.operation,
        ...(input.storyId ? { story: input.storyId } : {}),
        status: rejected ? "rejected_too_large" : "large_payload",
        payloadBytes,
        payloadLimitBytes: PAYLOAD_LIMIT_BYTES,
        ...(rejected ? { errorClass: "storage_unavailable" as const } : {}),
      },
      "warn",
    );
    if (rejected) throw new SharedRedisPayloadTooLargeError(input.kind);
  }
  return serialized;
}

type KvRow = { value: string; expires_at: number | null };

function readKvRow(key: string): KvRow | null {
  const db = getDatabase();
  const row = db
    .prepare("SELECT value, expires_at FROM kv WHERE key = ?")
    .get(key) as KvRow | undefined;
  if (!row) return null;
  if (row.expires_at !== null && row.expires_at <= currentSeconds()) {
    db.prepare("DELETE FROM kv WHERE key = ?").run(key);
    return null;
  }
  return row;
}

function writeKvRow(key: string, value: string, ttlSeconds: number) {
  getDatabase()
    .prepare(
      `INSERT INTO kv (key, value, expires_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at`,
    )
    .run(key, value, expiresAtFor(ttlSeconds));
}

type CasResult = "ok" | "missing" | "conflict";

/** Compare `revision` inside a write transaction, then store the new value. */
function compareAndSwapJson(
  key: string,
  expectedRevision: number,
  nextValue: unknown,
  ttlSeconds: number,
): CasResult {
  return withTransaction((db) => {
    const row = db
      .prepare("SELECT value, expires_at FROM kv WHERE key = ?")
      .get(key) as KvRow | undefined;
    if (!row) return "missing";
    if (row.expires_at !== null && row.expires_at <= currentSeconds()) {
      db.prepare("DELETE FROM kv WHERE key = ?").run(key);
      return "missing";
    }
    let parsed: { revision?: unknown };
    try {
      parsed = JSON.parse(row.value) as { revision?: unknown };
    } catch {
      return "conflict";
    }
    const revision =
      typeof parsed.revision === "number" ? parsed.revision : 0;
    if (revision !== expectedRevision) return "conflict";
    db.prepare(
      `INSERT INTO kv (key, value, expires_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at`,
    ).run(key, JSON.stringify(nextValue), expiresAtFor(ttlSeconds));
    return "ok" satisfies CasResult;
  });
}

export function getStorageCapabilities(): StorageCapabilities {
  // SQLite in the single container is the durable store: there is no external
  // cache to fall back to, and the data directory outlives the process.
  return {
    durability: "shared",
    redisConfigured: false,
    shared: true,
    localFile: false,
    memory: false,
  };
}

export function isDurableStorageReady() {
  return true;
}

export function requireDurableStorage(reason?: string) {
  // Always durable in the self-hosted runtime; the parameter is kept so callers
  // that pass a diagnostic reason keep compiling.
  void reason;
}

export const assertDurableStorage = requireDurableStorage;

/**
 * Default per-user daily generation quota. `0` means unlimited, which is the
 * default so a fresh install can use every AI entry without an admin setting.
 */
export function getDailyFreeGenerationLimit() {
  const rawLimit = process.env.FREE_GENERATION_DAILY_LIMIT;
  if (!rawLimit?.trim()) return 0;
  const parsedLimit = Number.parseInt(rawLimit, 10);
  if (!Number.isFinite(parsedLimit) || parsedLimit < 0) return 0;
  return parsedLimit;
}

export function validateStoryId(storyId: string) {
  const normalized = storyId.trim();
  if (!STORY_ID_PATTERN.test(normalized)) {
    throw new Error("Invalid story id.");
  }
  return normalized;
}

function getStoryKey(storyId: string) {
  return `story:${storyId}`;
}

function getTextGenerationTaskKey(taskId: string) {
  return `text-task:${taskId}`;
}

function getCharacterReferenceKey(token: string) {
  return `character-reference:${token}`;
}

function validateTextGenerationTaskId(taskId: string) {
  const normalized = taskId.trim();
  if (!/^[A-Za-z0-9_-]{12,80}$/.test(normalized)) {
    throw new Error("Invalid text generation task id.");
  }
  return normalized;
}

function validateCharacterReferenceToken(token: string) {
  const normalized = token.trim();
  if (!/^[A-Za-z0-9_-]{32,96}$/.test(normalized)) {
    throw new Error("Invalid character reference token.");
  }
  return normalized;
}

function getStoryRevision(story: GeneratedStory | null) {
  return story && Number.isInteger(story.revision) && (story.revision ?? 0) >= 0
    ? story.revision!
    : 0;
}

function createRevisedStory(story: GeneratedStory, currentRevision: number) {
  return {
    ...story,
    revision: currentRevision + 1,
    updatedAt: new Date().toISOString(),
  };
}

function getTextGenerationTaskRevision(task: TextGenerationTask | null) {
  return task &&
    Number.isInteger(task.revision) &&
    (task.revision ?? 0) >= 0
    ? task.revision!
    : 0;
}

function createRevisedTextGenerationTask(
  task: TextGenerationTask,
  currentRevision: number,
) {
  return {
    ...task,
    revision: currentRevision + 1,
  };
}

function getDailyRateLimitWindow() {
  const shiftedNow = new Date(Date.now() + CHINA_TIME_OFFSET_MS);
  const day = shiftedNow.toISOString().slice(0, 10);
  const [year, month, date] = day.split("-").map(Number);
  const resetAt = Date.UTC(year, month - 1, date + 1) - CHINA_TIME_OFFSET_MS;
  const ttlSeconds = Math.max(60, Math.ceil((resetAt - Date.now()) / 1000));

  return { day, resetAt, ttlSeconds };
}

function getRateLimitKey(identifier: string, day: string) {
  return `ratelimit:${day}:${identifier}`;
}

export async function cacheCharacterReference(input: {
  bytes: Buffer;
  contentType: string;
}) {
  const token = crypto.randomBytes(32).toString("base64url");
  const now = Date.now();
  const reference: CachedCharacterReference = {
    contentType: input.contentType,
    base64: input.bytes.toString("base64"),
    createdAt: new Date(now).toISOString(),
    expiresAt: now + CHARACTER_REFERENCE_TTL_SECONDS * 1000,
  };
  const serialized = guardPayloadSize({
    kind: "character_reference",
    operation: "storage.character_reference_payload",
    value: reference,
  });
  writeKvRow(getCharacterReferenceKey(token), serialized, CHARACTER_REFERENCE_TTL_SECONDS);
  return token;
}

export async function getCachedCharacterReference(token: string) {
  const normalized = validateCharacterReferenceToken(token);
  const row = readKvRow(getCharacterReferenceKey(normalized));
  if (!row) return null;
  try {
    const reference = JSON.parse(row.value) as CachedCharacterReference;
    if (!reference.base64 || !reference.contentType) return null;
    if (reference.expiresAt <= Date.now()) return null;
    return reference;
  } catch {
    return null;
  }
}

export async function getCachedCharacterReferenceDataUri(token: string) {
  const reference = await getCachedCharacterReference(token);
  return reference
    ? `data:${reference.contentType};base64,${reference.base64}`
    : null;
}

export const rateLimiter = {
  async reserve(identifier: string): Promise<RateLimitReservation> {
    const limit = getDailyFreeGenerationLimit();
    const { day, ttlSeconds } = getDailyRateLimitWindow();
    const key = getRateLimitKey(identifier, day);

    const result = withTransaction((db) => {
      const row = db
        .prepare("SELECT value, expires_at FROM kv WHERE key = ?")
        .get(key) as KvRow | undefined;
      const expired =
        !row || (row.expires_at !== null && row.expires_at <= currentSeconds());
      const current = expired ? 0 : Number.parseInt(row!.value, 10) || 0;
      const next = current + 1;
      db.prepare(
        `INSERT INTO kv (key, value, expires_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at`,
      ).run(key, String(next), expiresAtFor(ttlSeconds));
      return { success: next <= limit, count: next };
    });

    if (!result.success) {
      withTransaction((db) => {
        db.prepare(
          `UPDATE kv SET value = CAST(MAX(CAST(value AS INTEGER) - 1, 0) AS TEXT) WHERE key = ?`,
        ).run(key);
      });
      return { success: false, remaining: 0, release: async () => undefined };
    }

    return {
      success: true,
      remaining: Math.max(0, limit - result.count),
      release: async () => {
        withTransaction((db) => {
          const row = db
            .prepare("SELECT value FROM kv WHERE key = ?")
            .get(key) as { value: string } | undefined;
          if (!row) return;
          const current = Number.parseInt(row.value, 10) || 0;
          db.prepare("UPDATE kv SET value = ? WHERE key = ?").run(
            String(Math.max(0, current - 1)),
            key,
          );
        });
      },
    };
  },
};

export async function cacheStory(storyId: string, data: GeneratedStory) {
  const normalized = validateStoryId(storyId);
  const serialized = guardPayloadSize({
    kind: "story",
    operation: "storage.story_payload",
    value: data,
    storyId: normalized,
  });
  writeKvRow(getStoryKey(normalized), serialized, STORY_CACHE_TTL_SECONDS);
}

/**
 * Applies a whole-story transition with an optimistic revision check. The
 * mutator runs outside the transaction (it may await provider work), and the
 * compare-and-swap below guarantees concurrent page workers cannot overwrite
 * each other.
 */
export async function mutateCachedStory<T>(
  storyId: string,
  mutator: (
    story: GeneratedStory,
  ) => StoryMutationDecision<T> | null | Promise<StoryMutationDecision<T> | null>,
): Promise<StoryMutationOutcome<T> | null> {
  const normalized = validateStoryId(storyId);

  for (let attempt = 0; attempt < MAX_STORY_MUTATION_ATTEMPTS; attempt += 1) {
    const current = await getCachedStory(normalized);
    if (!current) return null;
    const decision = await mutator(current);
    if (!decision) return null;
    if (!decision.nextStory) {
      return { story: current, value: decision.value, updated: false };
    }
    const revised = createRevisedStory(
      decision.nextStory,
      getStoryRevision(current),
    );
    guardPayloadSize({
      kind: "story",
      operation: "storage.story_payload",
      value: revised,
      storyId: normalized,
    });
    const result = compareAndSwapJson(
      getStoryKey(normalized),
      getStoryRevision(current),
      revised,
      STORY_CACHE_TTL_SECONDS,
    );
    if (result === "ok") {
      return { story: revised, value: decision.value, updated: true };
    }
    if (result === "missing") return null;
  }
  throw new Error("Story update conflicted repeatedly.");
}

export async function getCachedStory(storyId: string) {
  const normalized = validateStoryId(storyId);
  const row = readKvRow(getStoryKey(normalized));
  if (!row) return null;
  try {
    const story = JSON.parse(row.value) as GeneratedStory;
    return story && story.id === normalized ? story : null;
  } catch {
    return null;
  }
}

export async function cacheTextGenerationTask(task: TextGenerationTask) {
  const taskId = validateTextGenerationTaskId(task.taskId);
  writeKvRow(
    getTextGenerationTaskKey(taskId),
    JSON.stringify(task),
    TEXT_GENERATION_TASK_TTL_SECONDS,
  );
}

export async function mutateCachedTextGenerationTask<T>(
  taskId: string,
  mutator: (
    task: TextGenerationTask,
  ) =>
    | TextGenerationTaskMutationDecision<T>
    | null
    | Promise<TextGenerationTaskMutationDecision<T> | null>,
  options: TextGenerationTaskMutationOptions = {},
): Promise<TextGenerationTaskMutationOutcome<T> | null> {
  const normalized = validateTextGenerationTaskId(taskId);
  const storyFence = options.publishStoryFence;
  if (storyFence) {
    validateStoryId(storyFence.storyId);
    if (!/^[A-Za-z0-9_-]{8,80}$/.test(storyFence.durableJobId)) {
      throw new Error("Invalid durable generation job id.");
    }
    if (
      !Number.isInteger(storyFence.durableJobAttempt) ||
      storyFence.durableJobAttempt < 1
    ) {
      throw new Error("Invalid durable generation job attempt.");
    }
  }

  for (
    let attempt = 0;
    attempt < MAX_TEXT_TASK_MUTATION_ATTEMPTS;
    attempt += 1
  ) {
    const current = await getCachedTextGenerationTask(normalized);
    if (!current) return null;
    if (storyFence) {
      const story = await getCachedStory(storyFence.storyId);
      if (
        !story ||
        story.id !== storyFence.storyId ||
        story.textGenerationJobId !== storyFence.durableJobId ||
        story.textGenerationJobAttempt !== storyFence.durableJobAttempt
      ) {
        return null;
      }
    }
    const decision = await mutator(current);
    if (!decision) return null;
    if (!decision.nextTask) {
      return { task: current, value: decision.value, updated: false };
    }
    const revised = createRevisedTextGenerationTask(
      decision.nextTask,
      getTextGenerationTaskRevision(current),
    );
    const result = compareAndSwapJson(
      getTextGenerationTaskKey(normalized),
      getTextGenerationTaskRevision(current),
      revised,
      TEXT_GENERATION_TASK_TTL_SECONDS,
    );
    if (result === "ok") {
      return { task: revised, value: decision.value, updated: true };
    }
    if (result === "missing") return null;
  }
  throw new Error("Text generation task update conflicted repeatedly.");
}

/**
 * Publishes a freshly computed Story only while the durable task still points
 * at the same job attempt. Task check and Story write happen in one SQLite
 * transaction, so there is no gap between lease validation and the write.
 */
export async function publishTextGenerationStory(input: {
  taskId: string;
  storyId: string;
  durableJobId: string;
  durableJobAttempt: number;
  story: GeneratedStory;
}): Promise<GeneratedStory | null> {
  const taskId = validateTextGenerationTaskId(input.taskId);
  const storyId = validateStoryId(input.storyId);
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(input.durableJobId)) {
    throw new Error("Invalid durable generation job id.");
  }
  if (
    !Number.isInteger(input.durableJobAttempt) ||
    input.durableJobAttempt < 1
  ) {
    throw new Error("Invalid durable generation job attempt.");
  }

  guardPayloadSize({
    kind: "story",
    operation: "storage.story_payload",
    value: input.story,
    storyId,
  });

  return withTransaction((db) => {
    const taskRow = db
      .prepare("SELECT value, expires_at FROM kv WHERE key = ?")
      .get(getTextGenerationTaskKey(taskId)) as KvRow | undefined;
    if (!taskRow) return null;
    if (taskRow.expires_at !== null && taskRow.expires_at <= currentSeconds()) {
      return null;
    }
    let task: TextGenerationTask;
    try {
      task = JSON.parse(taskRow.value) as TextGenerationTask;
    } catch {
      return null;
    }
    if (
      task.taskId !== taskId ||
      task.storyId !== storyId ||
      task.status !== "generating_text" ||
      task.durableJobId !== input.durableJobId ||
      task.durableJobAttempt !== input.durableJobAttempt
    ) {
      return null;
    }

    const storyRow = db
      .prepare("SELECT value, expires_at FROM kv WHERE key = ?")
      .get(getStoryKey(storyId)) as KvRow | undefined;
    let currentStory: GeneratedStory | null = null;
    if (storyRow && !(storyRow.expires_at !== null && storyRow.expires_at <= currentSeconds())) {
      try {
        currentStory = JSON.parse(storyRow.value) as GeneratedStory;
      } catch {
        currentStory = null;
      }
    }
    if (
      currentStory &&
      currentStory.textGenerationJobId === input.durableJobId &&
      (currentStory.textGenerationJobAttempt ?? 0) > input.durableJobAttempt
    ) {
      return null;
    }

    const revised = createRevisedStory(
      {
        ...input.story,
        textGenerationJobId: input.durableJobId,
        textGenerationJobAttempt: input.durableJobAttempt,
      },
      getStoryRevision(currentStory),
    );
    db.prepare(
      `INSERT INTO kv (key, value, expires_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at`,
    ).run(
      getStoryKey(storyId),
      JSON.stringify(revised),
      expiresAtFor(STORY_CACHE_TTL_SECONDS),
    );
    return revised;
  });
}

export async function createTextGenerationTaskIfAbsent(
  task: TextGenerationTask,
  options: { requireDurable?: boolean } = {},
): Promise<{ task: TextGenerationTask; created: boolean }> {
  const taskId = validateTextGenerationTaskId(task.taskId);
  if (options.requireDurable) requireDurableStorage();

  return withTransaction((db) => {
    const row = db
      .prepare("SELECT value, expires_at FROM kv WHERE key = ?")
      .get(getTextGenerationTaskKey(taskId)) as KvRow | undefined;
    const live =
      row && !(row.expires_at !== null && row.expires_at <= currentSeconds());
    if (live) {
      try {
        const existing = JSON.parse(row!.value) as TextGenerationTask;
        return { task: existing, created: false };
      } catch {
        // Corrupt row: fall through and overwrite with the fresh task.
      }
    }
    db.prepare(
      `INSERT INTO kv (key, value, expires_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at`,
    ).run(
      getTextGenerationTaskKey(taskId),
      JSON.stringify(task),
      expiresAtFor(TEXT_GENERATION_TASK_TTL_SECONDS),
    );
    return { task, created: true };
  });
}

export async function getCachedTextGenerationTask(taskId: string) {
  const normalized = validateTextGenerationTaskId(taskId);
  const row = readKvRow(getTextGenerationTaskKey(normalized));
  if (!row) return null;
  try {
    const task = JSON.parse(row.value) as TextGenerationTask;
    return task && task.taskId === normalized ? task : null;
  } catch {
    return null;
  }
}