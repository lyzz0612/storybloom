import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedUser } from "@/lib/auth/session";
import { FAMILY_NO_STORE, familyErrorResponse } from "@/lib/family/family-route-helpers";
import { FamilyStoreError, getFamilyCharacter } from "@/lib/family/family-store";
import {
  bindFamilyVoiceSample,
  deleteFamilyVoice,
  getFamilyCharacterVoiceRow,
} from "@/lib/family/family-voice-store";
import {
  FamilyVoiceMediaError,
  inspectFamilyVoiceSample,
} from "@/lib/family-voice-media-server";
import {
  FAMILY_VOICE_CONSENT_VERSION,
  FAMILY_VOICE_SAMPLE_BUCKET,
  areFamilyVoiceTypeAndExtensionCompatible,
  isFamilyVoiceCloningEnabled,
  normalizeFamilyVoiceContentType,
  parseOwnedFamilyVoiceSamplePath,
} from "@/lib/family-voice";
import { MimoFamilyVoiceError, readMimoVoiceSample } from "@/lib/mimo-family-voice-server";
import { allowIpRequest } from "@/lib/request-rate-limit";
import { readMediaObject, removeMediaObjects } from "@/lib/media/media-store";

export const runtime = "nodejs";
export const maxDuration = 120;

/**
 * Family voice (MiMo voice clone at synthesis time): the guardian records a
 * sample, confirms consent, and the sample is bound to a family character.
 * There is no provider-side enrollment, so binding is a single local write.
 */
const idSchema = z.string().uuid();
const requestSchema = z.object({
  sampleAudioPath: z.string().trim().min(1).max(512),
  sampleDurationSeconds: z.number().finite().min(10).max(60).optional(),
  consentConfirmed: z.literal(true),
  consentVersion: z.literal(FAMILY_VOICE_CONSENT_VERSION),
  reuseExisting: z.boolean().optional(),
});

function routeError(error: unknown, cleanupSample = false) {
  if (error instanceof z.ZodError) {
    return NextResponse.json(
      { error: "请刷新页面，确认小米 MiMo 录音授权并检查提交的录音。", ...(cleanupSample ? { cleanupSample } : {}) },
      { status: 400, headers: FAMILY_NO_STORE },
    );
  }
  if (error instanceof MimoFamilyVoiceError || error instanceof FamilyVoiceMediaError) {
    return NextResponse.json(
      { error: error.message, ...(cleanupSample ? { cleanupSample } : {}) },
      { status: error.status, headers: FAMILY_NO_STORE },
    );
  }
  if (error instanceof FamilyStoreError && cleanupSample) {
    return NextResponse.json(
      { error: error.message, cleanupSample },
      { status: error.status, headers: FAMILY_NO_STORE },
    );
  }
  return familyErrorResponse(error);
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  let samplePath = "";
  let userId = "";
  let bound = false;
  try {
    if (!isFamilyVoiceCloningEnabled()) {
      throw new FamilyStoreError(404, "家庭真人声音功能暂未开放。");
    }
    const user = await requireAuthenticatedUser(request);
    userId = user.id;
    const characterId = idSchema.parse((await context.params).id);
    const body = requestSchema.parse(await request.json().catch(() => null));
    const parsedPath = parseOwnedFamilyVoiceSamplePath(body.sampleAudioPath, user.id, characterId);
    if (!parsedPath) throw new FamilyStoreError(400, "录音文件路径无效。");
    samplePath = body.sampleAudioPath;
    if (!process.env.MIMO_API_KEY?.trim()) {
      throw new MimoFamilyVoiceError("家庭 MiMo 旁白尚未配置。", 503);
    }
    const allowed = await allowIpRequest(request, {
      limit: 12,
      window: "1 h",
      windowMs: 60 * 60 * 1_000,
      prefix: "family-voice-enrollment",
      identifier: user.id,
    });
    if (!allowed) throw new FamilyStoreError(429, "声音创建请求过于频繁，请稍后再试。");

    const character = getFamilyCharacter(user.id, characterId);
    if (!character) throw new FamilyStoreError(404, "没有找到这个家庭角色。");
    if (character.kind !== "person") {
      throw new FamilyStoreError(400, "只有家庭人物角色可以创建真人声音。");
    }
    const existing = getFamilyCharacterVoiceRow(user.id, characterId);
    if (body.reuseExisting && existing?.sample_audio_path !== samplePath) {
      throw new FamilyStoreError(409, "角色录音已变化，请刷新后重新确认授权。");
    }

    const stored = await readMediaObject(FAMILY_VOICE_SAMPLE_BUCKET, samplePath);
    if (!stored) throw new FamilyStoreError(400, "录音尚未上传完成，请重新提交。");
    const contentType = normalizeFamilyVoiceContentType(stored.contentType);
    if (!contentType || !areFamilyVoiceTypeAndExtensionCompatible(contentType, parsedPath.extension)) {
      throw new FamilyStoreError(415, "录音格式无效，请使用 WAV 或 MP3。");
    }
    const blob = new Blob([new Uint8Array(stored.data)], { type: contentType });
    const sample = await readMimoVoiceSample(blob);
    await inspectFamilyVoiceSample(blob, contentType);

    const replaced = bindFamilyVoiceSample({
      userId: user.id,
      characterId,
      sampleAudioPath: samplePath,
      sampleSha256: sample.sha256,
    });
    bound = true;
    if (replaced.length) await removeMediaObjects(FAMILY_VOICE_SAMPLE_BUCKET, replaced).catch(() => 0);
    return NextResponse.json({ ok: true, status: "ready" }, { headers: FAMILY_NO_STORE });
  } catch (error) {
    // A freshly uploaded sample that was not bound is useless; let the client delete it.
    const cleanupSample = Boolean(samplePath && userId && !bound);
    return routeError(error, cleanupSample);
  }
}

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuthenticatedUser(request);
    const characterId = idSchema.parse((await context.params).id);
    const voice = getFamilyCharacterVoiceRow(user.id, characterId);
    return NextResponse.json(
      { ok: true, status: voice ? voice.status : "absent" },
      { headers: FAMILY_NO_STORE },
    );
  } catch (error) {
    return routeError(error);
  }
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuthenticatedUser(request);
    const characterId = idSchema.parse((await context.params).id);
    const deleted = await deleteFamilyVoice(user.id, characterId);
    return NextResponse.json(
      { ok: true, status: deleted ? "deleted" : "absent" },
      { headers: FAMILY_NO_STORE },
    );
  } catch (error) {
    return routeError(error);
  }
}