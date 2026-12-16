import { NextRequest, NextResponse } from "next/server";
import { rejectAnonymous } from "@/lib/auth/require-user-response";
import { z } from "zod";
import { checkAudioRateLimit } from "@/lib/audio-rate-limit";
import {
  FamilyCharacterVoiceError,
  getFamilyCharacterVoiceForNarration,
} from "@/lib/family-character-voice-server";
import {
  ALLOWED_TTS_MODELS,
  ALLOWED_TTS_VOICES,
  NARRATION_FORMATS,
  NARRATION_MODES,
  NarrationAudioError,
  hasNarrationAudio,
  prepareNarrationAudio,
  resolveNarrationRequest,
  type NarrationAudioResult,
  type NarrationProgressStage,
} from "@/lib/narration-audio-server";
import {
  AuthenticationError,
  requireAuthenticatedUser,
} from "@/lib/auth/session";
import { QUOTA_EXHAUSTED_MESSAGE, quotaScopes, reserveGeneration } from "@/lib/auth/quota";

export const runtime = "nodejs";
export const maxDuration = 60;

const audioSchema = z
  .object({
    storyId: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9_-]{1,160}$/)
      .optional(),
    text: z.string().trim().min(1).max(5000).optional(),
    mode: z.enum(NARRATION_MODES).optional(),
    model: z.enum(ALLOWED_TTS_MODELS).optional(),
    voice: z.enum(ALLOWED_TTS_VOICES).optional(),
    format: z.enum(NARRATION_FORMATS).optional(),
    sampleRate: z.literal(24_000).optional(),
    familyCharacterId: z.string().uuid().optional(),
    familyVoiceRevision: z.string().max(64).optional(),
  })
  .superRefine((value, context) => {
    if (!value.storyId && !value.text) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "storyId 或 text 至少需要提供一项。",
        path: ["storyId"],
      });
    }
  });

function encodeSse(event: string, data: unknown) {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

function errorResponse(error: unknown) {
  const status =
    error instanceof NarrationAudioError ||
    error instanceof AuthenticationError ||
    error instanceof FamilyCharacterVoiceError
      ? error.status
      : 500;
  const message = error instanceof Error ? error.message : "音频生成失败。";
  return NextResponse.json({ error: message }, { status });
}

function createAudioStream(
  request: Awaited<ReturnType<typeof resolveNarrationRequest>>,
  releaseQuota?: () => Promise<void>,
) {
  const encoder = new TextEncoder();

  return new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const send = (event: string, data: unknown) => {
        if (closed) return;
        controller.enqueue(encoder.encode(encodeSse(event, data)));
      };
      const close = () => {
        if (closed) return;
        closed = true;
        controller.close();
      };

      send("progress", {
        stage: "connected",
        model: request.model,
        voice: request.publicVoice,
      });

      void prepareNarrationAudio(request, {
        onProgress(progress: {
          stage: NarrationProgressStage;
          model: string;
          voice: string;
        }) {
          send("progress", progress);
        },
      })
        .then((result: NarrationAudioResult) => {
          // The audio was already on disk when synthesis finished: refund.
          if (result.cached) void releaseQuota?.().catch(() => undefined);
          send("final", result);
          close();
        })
        .catch((error: unknown) => {
          void releaseQuota?.().catch(() => undefined);
          console.error("[audio]", error);
          send("error", {
            error: error instanceof Error ? error.message : "音频生成失败。",
          });
          close();
        });
    },
  });
}

export async function POST(req: NextRequest) {
  const anonymous = await rejectAnonymous(req);
  if (anonymous) return anonymous;
  const clientIdentifier =
    req.headers.get("cf-connecting-ip")?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown";
  const rateLimit = await checkAudioRateLimit(clientIdentifier);
  if (!rateLimit.success) {
    return NextResponse.json(
      { error: "音频请求过于频繁，请稍后重试。" },
      {
        status: 429,
        headers: { "Retry-After": String(rateLimit.retryAfterSeconds) },
      },
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = audioSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "音频参数不完整，请检查后重试。", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  let releaseQuota: (() => Promise<void>) | undefined;

  try {
    const user = await requireAuthenticatedUser(req);
    const familyVoice = parsed.data.familyCharacterId
      ? await getFamilyCharacterVoiceForNarration(
          user.id,
          parsed.data.familyCharacterId,
        )
      : undefined;
    if (parsed.data.familyCharacterId && (!familyVoice ||
        (parsed.data.familyVoiceRevision && parsed.data.familyVoiceRevision !== familyVoice.revision))) {
      throw new FamilyCharacterVoiceError("家庭录音已变更或撤回，请重新打开视频面板。", 409);
    }
    const { familyCharacterId: _familyCharacterId, familyVoiceRevision: _revision, ...narrationInput } = parsed.data;
    // storyId always wins when its server-side story exists. text remains an
    // optional fallback for legacy, sample, and custom-book callers.
    const narrationRequest = await resolveNarrationRequest(narrationInput, {
      familyVoice: familyVoice || undefined,
    });

    // Read-aloud costs at most one daily charge: cached audio, a joined
    // in-flight request, and every further page that day are free.
    const quota = (await hasNarrationAudio(narrationRequest))
      ? null
      : reserveGeneration(user, { scope: quotaScopes.narration });
    if (quota && !quota.success) {
      return NextResponse.json(
        { error: QUOTA_EXHAUSTED_MESSAGE(quota.limit) },
        {
          status: 429,
          headers: {
            "X-RateLimit-Limit": String(quota.limit),
            "X-RateLimit-Remaining": "0",
          },
        },
      );
    }
    releaseQuota = quota ? quota.release : undefined;

    if (req.nextUrl.searchParams.get("stream") === "1") {
      return new Response(createAudioStream(narrationRequest, releaseQuota), {
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
        },
      });
    }

    const result = await prepareNarrationAudio(narrationRequest);
    // The audio turned out to be cached while this request waited: refund.
    if (result.cached) await releaseQuota?.().catch(() => undefined);
    return NextResponse.json(result);
  } catch (error) {
    await releaseQuota?.().catch(() => undefined);
    console.error("[audio]", error);
    return errorResponse(error);
  }
}
