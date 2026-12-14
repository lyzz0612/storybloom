import { after, NextResponse } from "next/server";
import sharp from "sharp";
import {
  createAiTask,
  finishAiTask,
  findActiveAiTask,
  getAiTask,
  markAiTaskRunning,
  type AiTaskRecord,
} from "@/lib/ai-tasks/ai-task-store";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { currentRevision } from "@/lib/drafts/draft-model";
import {
  beginDraftPageGeneration,
  commitDraftPageImage,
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
} from "@/lib/draft-illustration-task";
import { generateIllustration } from "@/lib/image-generator";
import { listFamilyCharacters } from "@/lib/family/family-store";
import { normalizeFamilyCharacterAppearance } from "@/lib/family-character-identity";
import { buildDraftIllustrationPrompt } from "@/lib/draft-illustration-prompt";
import { allowIpRequest } from "@/lib/request-rate-limit";
import type { FamilyCharacterInput } from "@/types";

export const runtime = "nodejs";
export const maxDuration = 300;

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const NO_STORE = { "Cache-Control": "private, no-store, max-age=0" };

function errorResponse(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers: NO_STORE });
}

/** Family rows carry the reference photos the image provider needs. */
function selectFamilyReferences(userId: string, ids: string[]) {
  if (!ids.length) return { familyCharacters: [] as FamilyCharacterInput[], castIds: [] as string[] };

  const rowsById = new Map(
    listFamilyCharacters(userId)
      .filter((row) => ids.includes(row.id))
      .map((row) => [row.id, row]),
  );
  const castIds = ids.filter((id) => rowsById.has(id));

  const familyCharacters = castIds.map((id) => {
    const row = rowsById.get(id)!;
    const referenceAssetPath = row.cartoonize
      ? row.canonical_photo_path || row.source_photo_path
      : row.source_photo_path || row.canonical_photo_path;
    return {
      id: row.id,
      name: row.display_name,
      relation: row.relationship,
      appearance: normalizeFamilyCharacterAppearance({
        name: row.display_name,
        relation: row.relationship,
        appearance: row.description?.trim() || `${row.relationship} ${row.display_name}`,
      }),
      referenceAssetPath: referenceAssetPath || undefined,
      sourceReferenceAssetPath: row.source_photo_path || undefined,
      canonicalReferenceAssetPath:
        row.cartoonize && row.canonical_photo_path ? row.canonical_photo_path : undefined,
      isProtagonist: false,
    } satisfies FamilyCharacterInput;
  });

  return { familyCharacters, castIds };
}

/** Normalize provider output before saving an independently editable page. */
async function toDataUri(imageUrl: string) {
  if (imageUrl.startsWith("data:image/svg+xml;charset=UTF-8,")) {
    const svg = decodeURIComponent(imageUrl.slice(imageUrl.indexOf(",") + 1));
    const bytes = await sharp(Buffer.from(svg), { limitInputPixels: 16_000_000 }).webp().toBuffer();
    return `data:image/webp;base64,${bytes.toString("base64")}`;
  }
  if (imageUrl.startsWith("data:")) return imageUrl;

  const response = await fetch(imageUrl, { signal: AbortSignal.timeout(45_000) });
  if (!response.ok) {
    throw new Error(`image-fetch-failed:${response.status}`);
  }
  const contentType = response.headers.get("content-type") || "image/png";
  if (!contentType.startsWith("image/")) {
    throw new Error("image-fetch-not-an-image");
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.byteLength > MAX_IMAGE_BYTES) {
    throw new Error("image-too-large");
  }
  return `data:${contentType};base64,${buffer.toString("base64")}`;
}

function accepted(task: AiTaskRecord) {
  return NextResponse.json(
    { taskId: task.id, status: "pending" },
    { status: 202, headers: NO_STORE },
  );
}

/**
 * Runs one illustration outside the request that asked for it. The result is
 * written here, so closing the tab no longer throws the picture away.
 */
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
    const familyIds = input.characters
      .map((character) => character.familyCharacterId)
      .filter((id): id is string => Boolean(id));
    const { familyCharacters, castIds } = selectFamilyReferences(task.userId, familyIds);
    const prompt = buildDraftIllustrationPrompt({
      pageKind: input.pageKind,
      page: input.page,
      innerPageCount: input.innerPageCount,
      title: input.title,
      text: input.text,
      description: input.description,
      style: input.style,
      characters: input.characters,
    });
    const generated = await generateIllustration(
      prompt,
      Math.floor(Math.random() * 999999),
      {
        storyId: input.draftId,
        pageNumber: input.page + 1,
        style: input.style,
        familyCharacters,
        castIds,
      },
    );
    const imageUrl = await toDataUri(generated.imageUrl);

    // If the page text changed while the picture was being drawn, publish it
    // anyway but say so: the money is already spent, silence would be worse.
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
    clearTimeout(deadline);
    // The page moved on (pages replaced or a newer attempt won): keep the row
    // as a cancellation instead of pretending the picture was published.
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

export async function POST(request: Request) {
  const user = await getAuthenticatedUser(request);
  if (!user) {
    return errorResponse("请先登录后再生成插画。", 401);
  }

  const body = await request.json().catch(() => null);
  const parsed = draftIllustrationSchema.safeParse(body);
  if (!parsed.success) {
    return errorResponse("插画请求缺少必要信息。", 400);
  }
  const input = parsed.data;
  const draft = getDraft(user.id, input.draftId);
  if (!draft) {
    return errorResponse("没有找到这份草稿。", 404);
  }
  const page = currentRevision(draft).pages[input.page];
  // A stale client could point at the wrong slot after a board rebuild.
  if (!page || page.kind !== input.pageKind) {
    return errorResponse("没有找到这一页。", 404);
  }

  // Another tab (or a reload of this one) is already drawing this page; joining
  // it costs nothing, so it must not consume the hourly allowance.
  const running = findActiveAiTask({
    userId: user.id,
    kind: "draft_illustration",
    targetId: input.draftId,
    pageId: page.id,
  });
  if (running) return accepted(running);

  if (
    !(await allowIpRequest(request, {
      limit: 40,
      window: "1 h",
      windowMs: 60 * 60 * 1000,
      prefix: "draft-illustration",
      identifier: input.draftId,
    }))
  ) {
    return errorResponse("生成太频繁了，请稍后再试。", 429);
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
    if (raced) return accepted(raced);
    console.error("[draft-illustration] enqueue failed", error);
    return errorResponse("暂时无法创建生成任务，请稍后再试。", 503);
  }

  if (
    !beginDraftPageGeneration({
      userId: user.id,
      draftId: input.draftId,
      pageId: page.id,
      jobId: task.id,
    })
  ) {
    finishAiTask(task.id, "cancelled", "页面已变化，请刷新后重试。");
    return errorResponse("草稿已经变化，请刷新后重试。", 409);
  }

  after(() => runIllustrationTask(task));
  return accepted(task);
}

export async function GET(request: Request) {
  const user = await getAuthenticatedUser(request);
  if (!user) {
    return errorResponse("请先登录后再查看生成结果。", 401);
  }
  const taskId = new URL(request.url).searchParams.get("taskId");
  if (!taskId || taskId.length > 64) {
    return errorResponse(DRAFT_ILLUSTRATION_TASK_MISSING, 400);
  }
  const task = getAiTask(user.id, taskId);
  if (!task) {
    return errorResponse(DRAFT_ILLUSTRATION_TASK_MISSING, 404);
  }

  if (task.status === "queued" || task.status === "running") {
    return NextResponse.json({ status: "pending" }, { status: 202, headers: NO_STORE });
  }
  if (task.status !== "complete") {
    return NextResponse.json(
      { status: "failed", error: task.error || DRAFT_ILLUSTRATION_FAILED },
      { headers: NO_STORE },
    );
  }

  const draft = getDraft(user.id, task.targetId);
  const page = draft && currentRevision(draft).pages.find((item) => item.id === task.pageId);
  if (!page) {
    return NextResponse.json(
      { status: "failed", error: "这一页已不存在。" },
      { headers: NO_STORE },
    );
  }
  return NextResponse.json({ status: "complete", page }, { headers: NO_STORE });
}
