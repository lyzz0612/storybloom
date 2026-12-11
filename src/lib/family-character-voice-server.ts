import "server-only";

import { getFamilyCharacter } from "@/lib/family/family-store";
import { getFamilyCharacterVoiceRow } from "@/lib/family/family-voice-store";
import {
  FAMILY_VOICE_CONSENT_VERSION,
  isFamilyVoiceCloningEnabled,
  parseOwnedFamilyVoiceSamplePath,
} from "@/lib/family-voice";
import type { TrustedFamilyVoice } from "@/lib/narration-audio-server";

export class FamilyCharacterVoiceError extends Error {
  readonly status: number;

  constructor(message: string, status: number, options?: ErrorOptions) {
    super(message, options);
    this.name = "FamilyCharacterVoiceError";
    this.status = status;
  }
}

/** Returns the consented sample for narration, or null when none is bound. */
export async function getFamilyCharacterVoiceForNarration(
  userId: string,
  familyCharacterId: string,
): Promise<TrustedFamilyVoice | null> {
  if (!isFamilyVoiceCloningEnabled()) {
    throw new FamilyCharacterVoiceError("家庭真人声音功能暂未开放。", 404);
  }
  const voice = getFamilyCharacterVoiceRow(userId, familyCharacterId);
  if (!voice) return null;
  if (voice.status !== "ready") {
    throw new FamilyCharacterVoiceError("这个家庭角色的声音尚未就绪，请到家庭角色页查看。", 409);
  }
  if (voice.consent_version !== FAMILY_VOICE_CONSENT_VERSION) {
    throw new FamilyCharacterVoiceError("请先在家庭角色页授权小米 MiMo 使用这段录音。", 409);
  }
  const owned = parseOwnedFamilyVoiceSamplePath(voice.sample_audio_path, userId, familyCharacterId);
  if (!owned || !["wav", "mp3"].includes(owned.extension) ||
      !voice.sample_sha256 || !/^[0-9a-f]{64}$/.test(voice.sample_sha256)) {
    throw new FamilyCharacterVoiceError("家庭录音绑定无效，请重新录制。", 409);
  }
  const character = getFamilyCharacter(userId, familyCharacterId);
  if (!character || character.kind !== "person") {
    throw new FamilyCharacterVoiceError("只有家庭人物角色可以使用真人声音。", 409);
  }
  return {
    familyCharacterId,
    sample: { path: voice.sample_audio_path, sha256: voice.sample_sha256 },
    revision: voice.updated_at,
  };
}