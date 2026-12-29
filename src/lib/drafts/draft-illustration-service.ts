import "server-only";

import { after } from "next/server";
import sharp from "sharp";
import {
  createAiTask,
  finishAiTask,
  findActiveAiTask,
  getAiTask,
  markAiTaskRunning,
  cancelAiTask,
  type AiTaskRecord,
} from "@/lib/ai-tasks/ai-task-store";
import { currentRevision } from "@/lib/drafts/draft-model";
import {
  beginDraftPageGeneration,
  commitDraftPageImage,
  snapshotDraftRevision,
  failDraftPageImage,
  getDraft,
} from "@/lib/drafts/draft-store";
import {
  DRAFT_ILLUSTRATION_FAILED,
  DRAFT_ILLUSTRATION_STALE_WARNING,
  DRAFT_ILLUSTRATION_TASK_MISSING,
  DRAFT_ILLUSTRATION_TIMEOUT_MS,
  draftIllustrationSchema,
  hashIllustrationInput,
  type DraftIllustrationInput,
} from "@/lib/draft-illustration-task";
import { generateIllustration } from "@/lib/image-generator";
import { selectDraftCastReferences } from "@/lib/draft-cast-references";
import { buildDraftIllustrationPrompt } from "@/lib/draft-illustration-prompt";
import { bookImageSize } from "@/lib/book-layout";
import { QUOTA_EXHAUSTED_MESSAGE, reserveGeneration } from "@/lib/auth/quota";
import { buildMediaUrl, removeMediaObjects, writeMediaObject } from "@/lib/media/media-store";

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const CANCELLED_ERROR = "生成任务已取消。";

export class DraftIllustrationServiceError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "DraftIllustrationServiceError";
  }
}

/** Normalize provider output into one WebP file for this draft directory. */
async function toWebpBytes(imageUrl: string) {
  let source: Buffer;
  if (imageUrl.startsWith("data:")) {
    const comma = imageUrl.indexOf(",");
    const header = imageUrl.slice(5, comma);
    const payload = imageUrl.slice(comma + 1);
    source = header.includes(";base64")
      ? Buffer.from(payload, "base64")
      : Buffer.from(decodeURIComponent(payload), "utf8");
  } else {
    const response = await fetch(imageUrl, { signal: AbortSignal.timeout(45_000) });
    if (!response.ok) {
      throw new Error(`image-fetch-failed:${response.status}`);
    }
    const contentType = response.headers.get("content-type") || "image/png";
    if (!contentType.startsWith("image/")) {
      throw new Error("image-fetch-not-an-image");
    }
    source = Buffer.from(await response.arrayBuffer());
  }
  if (source.byteLength > MAX_IMAGE_BYTES) {
    throw new Error("image-too-large");
  }
  return sharp(source, { limitInputPixels: 30_000_000 })
    .rotate()
    .webp({ quality: 90 })
    .toBuffer();
}

/** Runs outside the request that asked for the illustration. */
async function runIllustrationTask(task: AiTaskRecord) {
  if (!markAiTaskRunning(task.id)) return;
  const input = draftIllustrationSchema.parse(JSON.parse(task.payload));
  const pageId = task.pageId!;
  const deadline = setTimeout(() => {
    failDraftPageImage({
      userId: task.userId,
      draftId: task.targetId,
      pageId,
      jobId: task.id,
      error: DRAFT_ILLUSTRATION_FAILED,
    });
    finishAiTask(task.id, "failed", "生成超时。");
  }, DRAFT_ILLUSTRATION_TIMEOUT_MS);

  try {
    const { familyCharacters, castIds } = selectDraftCastReferences(task.userId, input.characters);
    const prompt = buildDraftIllustrationPrompt({
      pageKind: input.pageKind,
      page: input.page,
      innerPageCount: input.innerPageCount,
      title: input.title,
      text: input.text,
      description: input.description,
      style: input.style,
      characters: input.characters.map(({ name, role, appearance, familyCharacterId, referenceImage }) => ({
        name,
        role,
        appearance,
        hasReference: Boolean(familyCharacterId || referenceImage),
      })),
    });
    const generated = await generateIllustration(
      prompt,
      Math.floor(Math.random() * 999999),
      {
        storyId: input.draftId,
        pageNumber: input.page + 1,
        style: input.style,
        imageSize: bookImageSize(input.pageKind),
        auditCategory: "draft_illustration",
        familyCharacters,
        castIds,
      },
    );
    const bytes = await toWebpBytes(generated.imageUrl);
    const path = `${task.userId}/${task.targetId}/${pageId}-${task.id}.webp`;
    await writeMediaObject({
      bucket: "drafts",
      path,
      data: bytes,
      contentType: "image/webp",
    });
    const imageUrl = buildMediaUrl("drafts", path);

    // The money is already spent if the text changed during generation. Publish
    // the image with a warning rather than silently discarding the result.
    const draft = getDraft(task.userId, task.targetId);
    const current = draft && currentRevision(draft).pages.find((item) => item.id === pageId);
    const warning =
      current &&
      hashIllustrationInput({
        ...input,
        text: current.text,
        description: current.description,
      }) !== task.promptHash
        ? DRAFT_ILLUSTRATION_STALE_WARNING
        : undefined;

    const committed = commitDraftPageImage({
      userId: task.userId,
      draftId: task.targetId,
      pageId,
      jobId: task.id,
      imageUrl,
      warning,
    });
    if (!committed) {
      await removeMediaObjects("drafts", [path]).catch(() => {});
    }
    clearTimeout(deadline);
    finishAiTask(
      task.id,
      committed ? "complete" : "cancelled",
      committed ? undefined : "页面已被替换，本次结果未写入。",
    );
  } catch (error) {
    clearTimeout(deadline);
    console.error("[draft-illustration]", error);
    failDraftPageImage({
      userId: task.userId,
      draftId: task.targetId,
      pageId,
      jobId: task.id,
      error: DRAFT_ILLUSTRATION_FAILED,
    });
    finishAiTask(task.id, "failed", DRAFT_ILLUSTRATION_FAILED);
  }
}

/**
 * Validates ownership, joins an active attempt when possible, reserves quota,
 * marks the page pending and schedules the real background task with after().
 */
export async function enqueueDraftIllustration(
  user: { id: string; dailyLimit: number | null },
  rawInput: unknown,
) {
  const parsed = draftIllustrationSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new DraftIllustrationServiceError(400, "插画请求缺少必要信息。");
  }
  const input = parsed.data;
  const draft = getDraft(user.id, input.draftId);
  if (!draft) {
    throw new DraftIllustrationServiceError(404, "没有找到这份草稿。");
  }
  const page = currentRevision(draft).pages[input.page];
  // A stale client could point at the wrong slot after a board rebuild.
  if (!page || page.kind !== input.pageKind) {
    throw new DraftIllustrationServiceError(404, "没有找到这一页。");
  }

  // Joining another tab's active attempt does not consume the daily allowance.
  const running = findActiveAiTask({
    userId: user.id,
    kind: "draft_illustration",
    targetId: input.draftId,
    pageId: page.id,
  });
  if (running) return { taskId: running.id, status: "pending" as const };

  // Starting a new illustration freezes the text/style it was based on.
  snapshotDraftRevision(user.id, input.draftId);
  const quota = reserveGeneration(user);
  if (!quota.success) {
    throw new DraftIllustrationServiceError(429, QUOTA_EXHAUSTED_MESSAGE(quota.limit));
  }

  let task: AiTaskRecord;
  try {
    task = createAiTask({
      userId: user.id,
      kind: "draft_illustration",
      targetId: input.draftId,
      pageId: page.id,
      payload: input,
      promptHash: hashIllustrationInput(input),
    });
  } catch (error) {
    // The partial unique index caught a concurrent insert; join that task.
    const raced = findActiveAiTask({
      userId: user.id,
      kind: "draft_illustration",
      targetId: input.draftId,
      pageId: page.id,
    });
    await quota.release().catch(() => undefined);
    if (raced) return { taskId: raced.id, status: "pending" as const };
    console.error("[draft-illustration] enqueue failed", error);
    throw new DraftIllustrationServiceError(503, "暂时无法创建生成任务，请稍后再试。");
  }

  if (
    !beginDraftPageGeneration({
      userId: user.id,
      draftId: input.draftId,
      pageId: page.id,
      jobId: task.id,
    })
  ) {
    await quota.release().catch(() => undefined);
    finishAiTask(task.id, "cancelled", "页面已变化，请刷新后重试。");
    throw new DraftIllustrationServiceError(409, "草稿已经变化，请刷新后重试。");
  }

  after(() => runIllustrationTask(task));
  return { taskId: task.id, status: "pending" as const };
}

export type DraftIllustrationTaskResult =
  | { status: "pending" }
  | { status: "failed"; error: string }
  | { status: "complete"; page: ReturnType<typeof currentRevision>["pages"][number] };

/** Owner-scoped task polling shared by REST and MCP. */
export function getDraftIllustrationTask(userId: string, taskId: string | null): DraftIllustrationTaskResult {
  if (!taskId || taskId.length > 64) {
    throw new DraftIllustrationServiceError(400, DRAFT_ILLUSTRATION_TASK_MISSING);
  }
  const task = getAiTask(userId, taskId);
  if (!task || task.kind !== "draft_illustration") {
    throw new DraftIllustrationServiceError(404, DRAFT_ILLUSTRATION_TASK_MISSING);
  }

  if (task.status === "queued" || task.status === "running") {
    return { status: "pending" };
  }
  if (task.status !== "complete") {
    return { status: "failed", error: task.error || DRAFT_ILLUSTRATION_FAILED };
  }

  const draft = getDraft(userId, task.targetId);
  const page = draft && currentRevision(draft).pages.find((item) => item.id === task.pageId);
  if (!page) {
    return { status: "failed", error: "这一页已不存在。" };
  }
  return { status: "complete", page };
}

/** Cancels only an active task owned by this user and releases its page fence. */
export function cancelDraftIllustrationTask(userId: string, taskId: string) {
  const task = getAiTask(userId, taskId);
  if (!task || task.kind !== "draft_illustration") {
    throw new DraftIllustrationServiceError(404, DRAFT_ILLUSTRATION_TASK_MISSING);
  }
  if (task.status !== "queued" && task.status !== "running") {
    throw new DraftIllustrationServiceError(409, "生成任务已结束，无法取消。");
  }
  if (!cancelAiTask(task.id, CANCELLED_ERROR)) {
    throw new DraftIllustrationServiceError(409, "生成任务已结束，无法取消。");
  }
  if (task.pageId) {
    failDraftPageImage({
      userId,
      draftId: task.targetId,
      pageId: task.pageId,
      jobId: task.id,
      error: CANCELLED_ERROR,
    });
  }
  return { taskId: task.id, status: "cancelled" as const };
}
