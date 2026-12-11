import {
  FAMILY_VOICE_MAX_SAMPLE_BYTES,
  FAMILY_VOICE_SAMPLE_BUCKET,
  FAMILY_VOICE_TARGET_MODEL,
  LEGACY_BAILIAN_VOICE_MODEL,
  normalizeFamilyVoiceContentType,
} from "@/lib/family-voice";
import { loadFamilyData } from "@/lib/repositories/family-character-repository";

/**
 * Browser-side family voice access. Samples are uploaded through
 * `/api/family/characters/<id>/voice/sample`; the binding itself is created by
 * the existing POST `/api/family/characters/<id>/voice`. The first `client`
 * argument is unused and kept for call-site compatibility.
 */
type UnusedClient = unknown;

export const FAMILY_VOICE_SAMPLES_BUCKET = FAMILY_VOICE_SAMPLE_BUCKET;

export type FamilyCharacterVoiceStatus =
  | "processing"
  | "ready"
  | "failed"
  | "deleting";

export interface FamilyCharacterVoiceSafeRow {
  id: string;
  family_character_id: string;
  profile_id: string;
  user_id: string;
  sample_audio_path: string;
  sample_duration_seconds: number;
  target_model: typeof FAMILY_VOICE_TARGET_MODEL | typeof LEGACY_BAILIAN_VOICE_MODEL;
  status: FamilyCharacterVoiceStatus;
  error_message: string | null;
  consent_confirmed_at: string;
  consent_version: string;
  created_at: string;
  updated_at: string;
}

const CONTENT_TYPE_BY_EXTENSION: Record<string, string> = {
  wav: "audio/wav",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
};

export async function listFamilyCharacterVoices<
  T extends FamilyCharacterVoiceSafeRow = FamilyCharacterVoiceSafeRow,
>(
  _client: UnusedClient,
  filter: { userId?: string; profileId?: string; familyCharacterId?: string } = {},
  _options: { missingRelation?: "empty" | "throw" } = {},
) {
  void _client;
  void _options;
  const voices = (await loadFamilyData(true)).voices as T[];
  return filter.familyCharacterId
    ? voices.filter((voice) => voice.family_character_id === filter.familyCharacterId)
    : voices;
}

/** `storagePath` is `<userId>/<characterId>/<uuid>.<ext>`. */
export async function uploadFamilyVoiceSample(
  _client: UnusedClient,
  storagePath: string,
  blob: Blob,
  options: { contentType?: string } = {},
) {
  void _client;
  const segments = storagePath.split("/");
  const characterId = segments[1];
  const extension = segments[2]?.split(".").pop()?.toLowerCase() || "";
  const expected = CONTENT_TYPE_BY_EXTENSION[extension];
  if (segments.length !== 3 || !characterId || !expected) {
    throw new Error("family-voice-sample-path-invalid");
  }
  if (blob.size <= 0 || blob.size > FAMILY_VOICE_MAX_SAMPLE_BYTES) {
    throw new Error("family-voice-sample-size-invalid");
  }
  if (normalizeFamilyVoiceContentType(options.contentType || blob.type || expected) !== expected) {
    throw new Error("family-voice-sample-content-type-invalid");
  }
  const response = await fetch(
    `/api/family/characters/${encodeURIComponent(characterId)}/voice/sample?file=${encodeURIComponent(segments[2])}`,
    {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": expected },
      body: blob,
    },
  );
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error || "录音上传失败，请稍后重试。");
  }
  return storagePath;
}

export async function removeFamilyVoiceSamples(
  _client: UnusedClient,
  storagePaths: string[],
) {
  void _client;
  for (const storagePath of Array.from(new Set(storagePaths.filter(Boolean)))) {
    const [, characterId, file] = storagePath.split("/");
    if (!characterId || !file) continue;
    await fetch(
      `/api/family/characters/${encodeURIComponent(characterId)}/voice/sample?file=${encodeURIComponent(file)}`,
      { method: "DELETE", credentials: "same-origin" },
    );
  }
}