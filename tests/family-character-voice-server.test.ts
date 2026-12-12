import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getFamilyCharacterVoiceRow: vi.fn(),
  getFamilyCharacter: vi.fn(),
}));

vi.mock("@/lib/family/family-voice-store", () => ({
  getFamilyCharacterVoiceRow: mocks.getFamilyCharacterVoiceRow,
}));

vi.mock("@/lib/family/family-store", () => ({
  getFamilyCharacter: mocks.getFamilyCharacter,
}));

import {
  FamilyCharacterVoiceError,
  getFamilyCharacterVoiceForNarration,
} from "@/lib/family-character-voice-server";

function mockVoice(
  voice: unknown,
  character: unknown = { kind: "person" },
) {
  mocks.getFamilyCharacterVoiceRow.mockReturnValue(voice);
  mocks.getFamilyCharacter.mockReturnValue(character);
}

describe("family character voice narration lookup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_FAMILY_VOICE_CLONING_ENABLED = "1";
  });

  afterEach(() => {
    delete process.env.NEXT_PUBLIC_FAMILY_VOICE_CLONING_ENABLED;
  });

  it("does not read or use a cloned voice while the feature is disabled", async () => {
    delete process.env.NEXT_PUBLIC_FAMILY_VOICE_CLONING_ENABLED;

    await expect(
      getFamilyCharacterVoiceForNarration("user-1", "character-1"),
    ).rejects.toMatchObject({
      status: 404,
      message: expect.stringContaining("暂未开放"),
    } satisfies Partial<FamilyCharacterVoiceError>);
    expect(mocks.getFamilyCharacterVoiceRow).not.toHaveBeenCalled();
  });

  it("returns only the authorized sample for the current user and character", async () => {
    const userId = "11111111-1111-4111-8111-111111111111";
    const characterId = "22222222-2222-4222-8222-222222222222";
    const path = `${userId}/${characterId}/sample.wav`;
    const sha256 = "a".repeat(64);
    const consent = "2026-11-25T12:00:00.000Z";
    mockVoice({
      status: "ready",
      target_model: "mimo-v2.5-tts-voiceclone",
      consent_version: "mimo-2026-11",
      sample_audio_path: path,
      sample_sha256: sha256,
      updated_at: consent,
    });
    await expect(getFamilyCharacterVoiceForNarration(userId, characterId)).resolves.toEqual({
      familyCharacterId: characterId, sample: { path, sha256 }, revision: consent,
    });
    expect(mocks.getFamilyCharacterVoiceRow).toHaveBeenCalledWith(userId, characterId);
    expect(mocks.getFamilyCharacter).toHaveBeenCalledWith(userId, characterId);
  });

  it("requires renewed consent before using a legacy recording", async () => {
    mockVoice({ status: "ready", consent_version: "2026-08", voice_id: "legacy" });
    await expect(getFamilyCharacterVoiceForNarration("user", "character")).rejects.toMatchObject({
      status: 409, message: expect.stringContaining("授权"),
    });
  });

  it("keeps the existing narration path when no cloned voice exists", async () => {
    mockVoice(null);

    await expect(
      getFamilyCharacterVoiceForNarration("user-1", "character-1"),
    ).resolves.toBeNull();
  });

  it("does not silently use another voice while enrollment is incomplete", async () => {
    mockVoice({
      voice_id: null,
      status: "processing",
      updated_at: "2026-08-09T00:00:00.000Z",
    });

    await expect(
      getFamilyCharacterVoiceForNarration("user-1", "character-1"),
    ).rejects.toMatchObject({
      status: 409,
    } satisfies Partial<FamilyCharacterVoiceError>);
  });

  it("rejects a stale voice binding after a character becomes a pet", async () => {
    const userId = "11111111-1111-4111-8111-111111111111";
    const characterId = "22222222-2222-4222-8222-222222222222";
    mockVoice(
      {
        target_model: "mimo-v2.5-tts-voiceclone",
        consent_version: "mimo-2026-11",
        sample_audio_path: `${userId}/${characterId}/sample.wav`, sample_sha256: "a".repeat(64),
        status: "ready",
        updated_at: "2026-08-09T00:00:00.000Z",
      },
      { kind: "pet" },
    );

    await expect(
      getFamilyCharacterVoiceForNarration(userId, characterId),
    ).rejects.toMatchObject({ status: 409 } satisfies Partial<FamilyCharacterVoiceError>);
  });
});
