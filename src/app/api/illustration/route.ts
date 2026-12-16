import { after, NextRequest, NextResponse } from "next/server";
import { rejectAnonymous } from "@/lib/auth/require-user-response";
import crypto from "node:crypto";
import { z } from "zod";
import {
  getImageToImageProviderForPage,
  getProviderForPage,
} from "@/lib/image-generator";
import {
  DURABLE_ILLUSTRATION_RECOVERY_THRESHOLD_MS,
  getImageStartedAtMs,
  INTERRUPTED_ILLUSTRATION_ERROR,
  isExpiredPendingIllustration,
  isRecentPendingIllustration,
  normalizeIllustrationPageForClient,
} from "@/lib/illustration-request-policy";
import {
  getFreeRegenerationFallbackProviders,
} from "@/lib/illustration-regeneration-policy";
import { hasFamilyCharacterReference } from "@/lib/family-story-characters";
import { allowIpRequest } from "@/lib/request-rate-limit";
import { getCachedStory, mutateCachedStory } from "@/lib/storage";
import {
  executeIllustrationGeneration,
  getIllustrationAssetMode,
  type IllustrationAssetPrincipals,
} from "@/lib/illustration-generation-executor";
import {
  attachStoryAssetSessionCookie,
  resolveStoryAssetRequestPrincipal,
  type StoryAssetRequestPrincipal,
} from "@/lib/story-asset-principal";
import { canAccessGenerationResource } from "@/lib/generation-authorization";
import { QUOTA_EXHAUSTED_MESSAGE, quotaScopes, reserveGeneration } from "@/lib/auth/quota";
import { getAuthenticatedUser } from "@/lib/auth/session";

import {
  classifyGenerationError,
  logGenerationEvent,
} from "@/lib/generation-observability";
import type { GeneratedStory, StoryPage } from "@/types";

export const runtime = "nodejs";
export const maxDuration = 300;

const DEFAULT_ILLUSTRATION_RATE_LIMIT_PER_STORY = 64;


function getIllustrationRateLimitPerStory() {
  const configured = Number.parseInt(
    process.env.ILLUSTRATION_RATE_LIMIT_PER_STORY || "",
    10,
  );
  return Number.isFinite(configured) && configured >= 8
    ? configured
    : DEFAULT_ILLUSTRATION_RATE_LIMIT_PER_STORY;
}

const illustrationSchema = z.object({
  storyId: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/),
  page: z.number().int().min(1).max(8),
  regenerationMode: z.enum(["free-fallback"]).optional(),
});

const illustrationQuerySchema = z.object({
  storyId: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/),
  page: z.coerce.number().int().min(1).max(8),
});

function getPagePayload(story: GeneratedStory, pageNumber: number) {
  const page = story.pages.find((item) => item.page === pageNumber);
  if (!page) {
    return null;
  }

  return {
    page: normalizeIllustrationPageForClient({
      ...page,
      imageDurableJob: undefined,
      imageJobId: undefined,
    }),
    allComplete: story.pages.every((item) => item.imageStatus === "complete"),
  };
}

function canReuseCompletedPage(page: StoryPage, regenerate: boolean) {
  return !regenerate && page.imageStatus === "complete" && Boolean(page.imageUrl);
}

function pageUsesFamilyPhoto(
  story: GeneratedStory,
  page: GeneratedStory["pages"][number],
) {
  const castIds = new Set(page.castIds || []);
  return Boolean(
    story.input.familyCharacters?.some(
      (character) =>
        castIds.has(character.id) && hasFamilyCharacterReference(character),
    ),
  );
}

type PagePendingValue = {
  started: boolean;
  attemptId: string | null;
};

type PagePendingResult = PagePendingValue & {
  story: GeneratedStory;
};

async function markPagePending(
  story: GeneratedStory,
  pageNumber: number,
  durable: boolean,
  regenerate: boolean,
): Promise<PagePendingResult | null> {
  const attemptId = crypto.randomUUID();
  const outcome = await mutateCachedStory<PagePendingValue>(
    story.id,
    (latestStory) => {
      const targetPage = latestStory.pages.find(
        (page) => page.page === pageNumber,
      );
      if (!targetPage) return null;
      if (
        canReuseCompletedPage(targetPage, regenerate) ||
        isRecentPendingIllustration(
          durable
            ? targetPage
            : {
                ...targetPage,
                imageDurableJob: undefined,
                imageJobId: undefined,
              },
        )
      ) {
        return { value: { started: false, attemptId: null } };
      }

      const startedAt = new Date().toISOString();
      const plannedProvider = pageUsesFamilyPhoto(latestStory, targetPage) ||
        latestStory.input.customCharacterReferenceToken
        ? getImageToImageProviderForPage(pageNumber, latestStory.pages.length)
        : getProviderForPage(pageNumber, latestStory.pages.length);
      const requestAttempt = (targetPage.imageRequestCount || 0) + 1;
      const retry =
        regenerate ||
        (targetPage.imageRequestCount || 0) > 0 ||
        Boolean(targetPage.imageStartedAt || targetPage.imageCompletedAt) ||
        targetPage.imageStatus === "failed" ||
        targetPage.imageStatus === "complete";
      const pages = latestStory.pages.map((page) =>
        page.page === pageNumber
          ? {
              ...page,
              imageStatus: "pending" as const,
              imageError: undefined,
              imagePlannedProvider: plannedProvider,
              imageProvider: undefined,
              imageStartedAt: startedAt,
              imageAttemptId: attemptId,
              imageDurableJob: durable || undefined,
              imageJobId: undefined,
              imageCompletedAt: undefined,
              imageDurationMs: undefined,
              imageRequestCount: requestAttempt,
              imageRetryCount: (targetPage.imageRetryCount || 0) + (retry ? 1 : 0),
              imageAttempts: [],
              imageQuality: undefined,
            }
          : page,
      );
      return {
        nextStory: {
          ...latestStory,
          pages,
          status: "generating_images",
          generationMode: "live",
        },
        value: { started: true, attemptId },
      };
    },
  );

  return outcome
    ? { story: outcome.story, ...outcome.value }
    : null;
}

type IllustrationJobState =
  | { state: "active"; story: GeneratedStory }
  | { state: "completed"; story: GeneratedStory }
  | { state: "retryable"; story: GeneratedStory }
  | { state: "unknown"; story: GeneratedStory };

async function reconcileInterruptedIllustration(
  story: GeneratedStory,
  interruptedPage: StoryPage,
): Promise<IllustrationJobState> {
  const failed = await mutateCachedStory(story.id, (latestStory) => {
    const page = latestStory.pages.find(
      (item) => item.page === interruptedPage.page,
    );
    if (
      !page ||
      page.imageStatus !== "pending" ||
      page.imageAttemptId !== interruptedPage.imageAttemptId ||
      page.imageStartedAt !== interruptedPage.imageStartedAt ||
      page.imageJobId !== interruptedPage.imageJobId
    ) {
      return null;
    }
    const completedAt = new Date().toISOString();
    const startedAtMs = getImageStartedAtMs(page);
    const pages = latestStory.pages.map((item) =>
      item.page === page.page
        ? {
            ...item,
            imageStatus: "failed" as const,
            imageError: INTERRUPTED_ILLUSTRATION_ERROR,
            imageAttemptId: undefined,
            imageDurableJob: undefined,
            imageJobId: undefined,
            imageCompletedAt: completedAt,
            imageDurationMs:
              startedAtMs === null
                ? undefined
                : Math.max(0, Date.now() - startedAtMs),
          }
        : item,
    );
    return {
      nextStory: {
        ...latestStory,
        pages,
        status: pages.some(
          (item) =>
            item.imageStatus === "pending" || item.imageStatus === "demo",
        )
          ? ("generating_images" as const)
          : ("partially_failed" as const),
      },
      value: true,
    };
  });
  if (failed) return { state: "retryable", story: failed.story };

  // A worker may have published while the status request was reconciling.
  // Re-read instead of allowing the stale request snapshot to overwrite it.
  const refreshed = (await getCachedStory(story.id)) || story;
  const refreshedPage = refreshed.pages.find(
    (item) => item.page === interruptedPage.page,
  );
  return refreshedPage?.imageStatus === "pending"
    ? { state: "unknown", story: refreshed }
    : { state: "completed", story: refreshed };
}

function illustrationAssetPrincipals(
  resolved: StoryAssetRequestPrincipal,
): IllustrationAssetPrincipals {
  return {
    ownerPrincipal: resolved.anonymousPrincipal,
    ...(resolved.userPrincipal
      ? { grantedPrincipal: resolved.userPrincipal }
      : {}),
  };
}

function withAssetSessionCookie<T extends NextResponse>(
  response: T,
  resolved?: StoryAssetRequestPrincipal,
) {
  return resolved
    ? attachStoryAssetSessionCookie(response, resolved)
    : response;
}

function responseWithAssetSession(
  response: NextResponse,
  resolved: StoryAssetRequestPrincipal | null,
) {
  return withAssetSessionCookie(response, resolved || undefined);
}

export async function GET(req: NextRequest) {
  const anonymous = await rejectAnonymous(req);
  if (anonymous) return anonymous;
  const parsed = illustrationQuerySchema.safeParse({
    storyId: req.nextUrl.searchParams.get("storyId"),
    page: req.nextUrl.searchParams.get("page"),
  });

  if (!parsed.success) {
    return NextResponse.json(
      { error: "插图查询参数不完整，请检查后重试。", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const assetMode = getIllustrationAssetMode();
  if (assetMode.reason === "storage_not_ready") {
    return NextResponse.json(
      { error: "插图资产服务暂不可用，请稍后重试。" },
      { status: 503 },
    );
  }
  const resolvedPrincipal = assetMode.enabled
    ? await resolveStoryAssetRequestPrincipal(req).catch(() => null)
    : null;
  if (assetMode.enabled && !resolvedPrincipal) {
    return NextResponse.json(
      { error: "插图资产服务暂不可用，请稍后重试。" },
      { status: 503 },
    );
  }

  const story = await getCachedStory(parsed.data.storyId);
  if (!story) {
    return withAssetSessionCookie(
      NextResponse.json(
        { error: "没有找到对应故事，请重新生成。" },
        { status: 404 },
      ),
      resolvedPrincipal || undefined,
    );
  }
  const authorizationPrincipal = story.generationPrincipalIds?.length
    ? resolvedPrincipal ||
      (await resolveStoryAssetRequestPrincipal(req).catch(() => null))
    : resolvedPrincipal;
  if (
    story.generationPrincipalIds?.length &&
    (!authorizationPrincipal ||
      !canAccessGenerationResource(story, authorizationPrincipal))
  ) {
    return responseWithAssetSession(
      NextResponse.json(
        { error: "没有找到对应故事，请重新生成。" },
        { status: 404 },
      ),
      authorizationPrincipal,
    );
  }

  const page = story.pages.find((item) => item.page === parsed.data.page);
  const jobState =
    page && isExpiredPendingIllustration(page)
      ? await reconcileInterruptedIllustration(story, page)
      : null;
  const responseStory = jobState?.story || story;
  const payload = getPagePayload(responseStory, parsed.data.page);
  if (!payload) {
    return responseWithAssetSession(
      NextResponse.json({ error: "没有找到对应页面。" }, { status: 404 }),
      authorizationPrincipal,
    );
  }

  if (jobState?.state === "active" || jobState?.state === "unknown") {
    return responseWithAssetSession(
      NextResponse.json(
        { status: "accepted", ...payload, reused: true },
        { status: 202 },
      ),
      authorizationPrincipal,
    );
  }

  return responseWithAssetSession(
    NextResponse.json(payload),
    authorizationPrincipal,
  );
}

export async function POST(req: NextRequest) {
  const anonymous = await rejectAnonymous(req);
  if (anonymous) return anonymous;
  const body = await req.json().catch(() => null);
  const parsed = illustrationSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "插图参数不完整，请检查后重试。", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const assetMode = getIllustrationAssetMode();
  if (assetMode.reason === "storage_not_ready") {
    return NextResponse.json(
      { error: "插图资产服务暂不可用，请稍后重试。" },
      { status: 503 },
    );
  }
  const resolvedPrincipal = assetMode.enabled
    ? await resolveStoryAssetRequestPrincipal(req).catch(() => null)
    : null;
  if (assetMode.enabled && !resolvedPrincipal) {
    return NextResponse.json(
      { error: "插图资产服务暂不可用，请稍后重试。" },
      { status: 503 },
    );
  }

  const story = await getCachedStory(parsed.data.storyId);
  if (!story) {
    return responseWithAssetSession(
      NextResponse.json(
        { error: "没有找到对应故事，请重新生成。" },
        { status: 404 },
      ),
      resolvedPrincipal,
    );
  }
  const authorizationPrincipal = story.generationPrincipalIds?.length
    ? resolvedPrincipal ||
      (await resolveStoryAssetRequestPrincipal(req).catch(() => null))
    : resolvedPrincipal;
  if (
    story.generationPrincipalIds?.length &&
    (!authorizationPrincipal ||
      !canAccessGenerationResource(story, authorizationPrincipal))
  ) {
    return responseWithAssetSession(
      NextResponse.json(
        { error: "没有找到对应故事，请重新生成。" },
        { status: 404 },
      ),
      authorizationPrincipal,
    );
  }

  if (["generating_text", "reviewing_outline"].includes(story.status)) {
    return responseWithAssetSession(
      NextResponse.json(
        { error: "请先确认故事大纲，再开始生成插图。" },
        { status: 409 },
      ),
      authorizationPrincipal,
    );
  }

  const initialTargetPage = story.pages.find(
    (page) => page.page === parsed.data.page,
  );
  if (!initialTargetPage) {
    return responseWithAssetSession(
      NextResponse.json({ error: "没有找到对应页面。" }, { status: 404 }),
      authorizationPrincipal,
    );
  }

  const currentStory = story;
  const targetPage = currentStory.pages.find(
    (page: StoryPage) => page.page === parsed.data.page,
  );
  if (!targetPage) {
    return responseWithAssetSession(
      NextResponse.json({ error: "没有找到对应页面。" }, { status: 404 }),
      authorizationPrincipal,
    );
  }

  const regenerate = parsed.data.regenerationMode === "free-fallback";
  if (canReuseCompletedPage(targetPage, regenerate)) {
    const payload = getPagePayload(currentStory, parsed.data.page);
    return responseWithAssetSession(
      NextResponse.json(payload),
      authorizationPrincipal,
    );
  }

  if (
    isRecentPendingIllustration({
      ...targetPage,
      imageDurableJob: undefined,
      imageJobId: undefined,
    },
    )
  ) {
    const payload = getPagePayload(currentStory, parsed.data.page);
    return responseWithAssetSession(
      NextResponse.json(
        {
          status: "accepted",
          page: payload?.page || targetPage,
          allComplete: false,
          reused: true,
        },
        { status: 202 },
      ),
      authorizationPrincipal,
    );
  }

  const rateLimit = getIllustrationRateLimitPerStory();
  if (
    !(await allowIpRequest(req, {
      limit: rateLimit,
      window: "1 h",
      windowMs: 60 * 60 * 1000,
      prefix: "illustration",
      identifier: parsed.data.storyId,
    }))
  ) {
    return responseWithAssetSession(
      NextResponse.json(
        { error: "这本绘本的插图重试次数较多，请稍后再试。" },
        {
          status: 429,
          headers: {
            "Retry-After": "3600",
            "X-RateLimit-Limit": String(rateLimit),
          },
        },
      ),
      authorizationPrincipal,
    );
  }

  const sessionUser = await getAuthenticatedUser(req);
  if (!sessionUser) {
    return responseWithAssetSession(
      NextResponse.json({ error: "请先登录后再继续。" }, { status: 401 }),
      authorizationPrincipal,
    );
  }
  // One book's illustrations cost one daily charge, however many pages or
  // redraws follow; a book already charged today keeps working after the quota
  // runs out.
  const quota = reserveGeneration(sessionUser, {
    scope: quotaScopes.storyIllustrations(parsed.data.storyId),
  });
  if (!quota.success) {
    return responseWithAssetSession(
      NextResponse.json(
        { error: QUOTA_EXHAUSTED_MESSAGE(quota.limit) },
        {
          status: 429,
          headers: {
            "X-RateLimit-Limit": String(quota.limit),
            "X-RateLimit-Remaining": "0",
          },
        },
      ),
      authorizationPrincipal,
    );
  }

  const pending = await markPagePending(
    currentStory,
    parsed.data.page,
    false,
    regenerate,
  );
  if (!pending) {
    await quota.release().catch(() => undefined);
    return responseWithAssetSession(
      NextResponse.json(
        { error: "故事状态已经变化，请刷新后重试。" },
        { status: 409 },
      ),
      authorizationPrincipal,
    );
  }
  const responseStory = pending.story;

  if (!pending.started || !pending.attemptId) {
    // Nothing was drawn (a pending attempt joined by this request): refund.
    await quota.release().catch(() => undefined);
    const payload = getPagePayload(responseStory, parsed.data.page);
    if (payload && canReuseCompletedPage(payload.page, regenerate)) {
      return responseWithAssetSession(
        NextResponse.json(payload),
        authorizationPrincipal,
      );
    }
    return responseWithAssetSession(
      NextResponse.json(
        {
          status: "accepted",
          page: payload?.page || targetPage,
          allComplete: false,
          reused: true,
        },
        { status: 202 },
      ),
      authorizationPrincipal,
    );
  }

  after(async () => {
    await executeIllustrationGeneration({
      story: pending.story,
      pageNumber: parsed.data.page,
      attemptId: pending.attemptId!,
      fallbackProviders:
        parsed.data.regenerationMode === "free-fallback"
          ? getFreeRegenerationFallbackProviders()
          : undefined,
      ...(authorizationPrincipal
        ? { assetPrincipals: illustrationAssetPrincipals(authorizationPrincipal) }
        : {}),
    });
  });

  return responseWithAssetSession(
    NextResponse.json(
      {
        status: "accepted",
        page:
          getPagePayload(responseStory, parsed.data.page)?.page || {
            ...targetPage,
            imageStatus: "pending",
          },
        allComplete: false,
      },
      { status: 202 },
    ),
    authorizationPrincipal,
  );
}
