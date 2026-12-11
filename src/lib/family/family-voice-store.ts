import "server-only";

import { getDatabase, nowIso } from "@/lib/db/sqlite";
import {
  FAMILY_VOICE_CONSENT_VERSION,
  FAMILY_VOICE_SAMPLE_BUCKET,
  FAMILY_VOICE_TARGET_MODEL,
} from "@/lib/family-voice";
import { removeMediaObjects } from "@/lib/media/media-store";

/**
 * MiMo family voice bindings: one recorded sample per family character plus
 * the consent it was recorded under. The hosted version also tracked Bailian
 * cloned-voice enrollment; that provider is gone, so only the sample remains.
 */
export type FamilyVoiceRow = {
  id: string;
  family_character_id: string;
  profile_id: string;
  user_id: string;
  sample_audio_path: string;
  sample_duration_seconds: number;
  sample_sha256: string | null;
  target_model: string;
  status: "ready" | "failed";
  error_message: string | null;
  consent_confirmed_at: string;
  consent_version: string;
  created_at: string;
  updated_at: string;
};

type StoredRow = {
  id: string;
  user_id: string;
  family_character_id: string;
  sample_audio_path: string | null;
  provider: string;
  status: string;
  consent_version: string | null;
  sample_sha256: string | null;
  created_at: string;
  updated_at: string;
};

function hydrate(row: StoredRow): FamilyVoiceRow {
  return {
    id: row.id,
    family_character_id: row.family_character_id,
    profile_id: row.user_id,
    user_id: row.user_id,
    sample_audio_path: row.sample_audio_path || "",
    sample_duration_seconds: 0,
    sample_sha256: row.sample_sha256,
    target_model: FAMILY_VOICE_TARGET_MODEL,
    status: row.status === "ready" ? "ready" : "failed",
    error_message: null,
    consent_confirmed_at: row.updated_at,
    consent_version: row.consent_version || "",
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function listFamilyCharacterVoiceRows(userId: string) {
  return (
    getDatabase()
      .prepare("SELECT * FROM family_character_voices WHERE user_id = ? ORDER BY updated_at DESC")
      .all(userId) as StoredRow[]
  ).map(hydrate);
}

export function getFamilyCharacterVoiceRow(userId: string, characterId: string) {
  const row = getDatabase()
    .prepare("SELECT * FROM family_character_voices WHERE user_id = ? AND family_character_id = ?")
    .get(userId, characterId) as StoredRow | undefined;
  return row ? hydrate(row) : null;
}

/** Binds a validated sample; returns the paths of samples it replaced. */
export function bindFamilyVoiceSample(input: {
  userId: string;
  characterId: string;
  sampleAudioPath: string;
  sampleSha256: string;
}) {
  const db = getDatabase();
  const previous = db
    .prepare("SELECT * FROM family_character_voices WHERE user_id = ? AND family_character_id = ?")
    .get(input.userId, input.characterId) as StoredRow | undefined;
  const now = nowIso();
  if (previous) {
    db.prepare(
      `UPDATE family_character_voices
       SET sample_audio_path = ?, sample_sha256 = ?, status = 'ready', provider = 'mimo',
           consent_version = ?, updated_at = ?
       WHERE id = ?`,
    ).run(input.sampleAudioPath, input.sampleSha256, FAMILY_VOICE_CONSENT_VERSION, now, previous.id);
  } else {
    db.prepare(
      `INSERT INTO family_character_voices
         (id, user_id, family_character_id, sample_audio_path, provider, status, consent_version, sample_sha256, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'mimo', 'ready', ?, ?, ?, ?)`,
    ).run(
      crypto.randomUUID(),
      input.userId,
      input.characterId,
      input.sampleAudioPath,
      FAMILY_VOICE_CONSENT_VERSION,
      input.sampleSha256,
      now,
      now,
    );
  }
  return previous?.sample_audio_path && previous.sample_audio_path !== input.sampleAudioPath
    ? [previous.sample_audio_path]
    : [];
}

/** Removes the sample file first, then the binding. */
export async function deleteFamilyVoice(userId: string, characterId: string) {
  const row = getFamilyCharacterVoiceRow(userId, characterId);
  if (!row) return false;
  if (row.sample_audio_path) {
    await removeMediaObjects(FAMILY_VOICE_SAMPLE_BUCKET, [row.sample_audio_path]);
  }
  getDatabase()
    .prepare("DELETE FROM family_character_voices WHERE user_id = ? AND family_character_id = ?")
    .run(userId, characterId);
  return true;
}