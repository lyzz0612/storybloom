import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The family voice route now binds a recorded MiMo sample with a single local
 * write (SQLite + local media). The hosted Supabase Postgres machinery —
 * remote Bailian voice registration/deletion, ambiguous-create snapshot CAS
 * tombstones, processing leases, and account voice-deletion locks — was
 * removed during the persistence migration. This file exercises the retained
 * route behavior against the current store/media boundaries.
 */
const mocks = vi.hoisted(() => {
  class FamilyStoreError extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.name = "FamilyStoreError";
      this.status = status;
    }
  }
  return {
    FamilyStoreError,
    requireAuthenticatedUser: vi.fn(),
    allowIpRequest: vi.fn(),
    inspectFamilyVoiceSample: vi.fn(),
    getFamilyCharacter: vi.fn(),
    getFamilyCharacterVoiceRow: vi.fn(),
    bindFamilyVoiceSample: vi.fn(),
    deleteFamilyVoice: vi.fn(),
    readMediaObject: vi.fn(),
    removeMediaObjects: vi.fn(),
  };
});

vi.mock("@/lib/auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/session")>();
  return {
    ...actual,
    requireAuthenticatedUser: mocks.requireAuthenticatedUser,
  };
});

vi.mock("@/lib/request-rate-limit", () => ({
  allowIpRequest: mocks.allowIpRequest,
}));

vi.mock("@/lib/family-voice-media-server", async (importOriginal) => {
  const actual = await importOriginal<
    typeof import("@/lib/family-voice-media-server")
  >();
  return {
    ...actual,
    inspectFamilyVoiceSample: mocks.inspectFamilyVoiceSample,
  };
});

vi.mock("@/lib/family/family-store", () => ({
  FamilyStoreError: mocks.FamilyStoreError,
  getFamilyCharacter: mocks.getFamilyCharacter,
}));

vi.mock("@/lib/family/family-voice-store", () => ({
  getFamilyCharacterVoiceRow: mocks.getFamilyCharacterVoiceRow,
  bindFamilyVoiceSample: mocks.bindFamilyVoiceSample,
  deleteFamilyVoice: mocks.deleteFamilyVoice,
}));

vi.mock("@/lib/media/media-store", () => ({
  readMediaObject: mocks.readMediaObject,
  removeMediaObjects: mocks.removeMediaObjects,
}));

import { FAMILY_VOICE_CONSENT_VERSION } from "@/lib/family-voice";
import { DELETE, GET, POST } from "@/app/api/family/characters/[id]/voice/route";

const CHARACTER_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";
const SAMPLE_PATH = `${USER_ID}/${CHARACTER_ID}/sample-new.wav`;

function createCharacter(overrides: Record<string, unknown> = {}) {
  return {
    id: CHARACTER_ID,
    user_id: USER_ID,
    profile_id: USER_ID,
    kind: "person",
    ...overrides,
  };
}

function createVoiceRow(overrides: Record<string, unknown> = {}) {
  return {
    family_character_id: CHARACTER_ID,
    user_id: USER_ID,
    sample_audio_path: `${USER_ID}/${CHARACTER_ID}/sample-old.wav`,
    sample_duration_seconds: 20,
    sample_sha256: "oldsha256",
    status: "ready",
    consent_version: FAMILY_VOICE_CONSENT_VERSION,
    ...overrides,
  };
}

function mediaRead(contentType: string, byteLength = 1024) {
  return {
    data: Buffer.from(new Uint8Array(byteLength)),
    relativePath: SAMPLE_PATH,
    contentType,
    byteSize: byteLength,
  };
}

async function callRoute(
  body: Record<string, unknown> = {
    sampleAudioPath: SAMPLE_PATH,
    sampleDurationSeconds: 20,
    consentConfirmed: true,
    consentVersion: FAMILY_VOICE_CONSENT_VERSION,
  },
) {
  return POST(
    new Request(`http://localhost/api/family/characters/${CHARACTER_ID}/voice`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: CHARACTER_ID }) },
  );
}

describe("family character voice route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAuthenticatedUser.mockResolvedValue({ id: USER_ID });
    mocks.allowIpRequest.mockResolvedValue(true);
    mocks.inspectFamilyVoiceSample.mockResolvedValue({
      durationSeconds: 19.75,
      container: "WAVE",
    });
    mocks.getFamilyCharacter.mockReturnValue(createCharacter());
    mocks.getFamilyCharacterVoiceRow.mockReturnValue(null);
    mocks.readMediaObject.mockResolvedValue(mediaRead("audio/wav"));
    mocks.removeMediaObjects.mockResolvedValue(0);
    mocks.bindFamilyVoiceSample.mockReturnValue([]);
    mocks.deleteFamilyVoice.mockResolvedValue(true);
    process.env.NEXT_PUBLIC_FAMILY_VOICE_CLONING_ENABLED = "1";
    vi.stubEnv("MIMO_API_KEY", "test-key");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    delete process.env.NEXT_PUBLIC_FAMILY_VOICE_CLONING_ENABLED;
  });

  it("rejects enrollment before authentication when the feature is disabled", async () => {
    delete process.env.NEXT_PUBLIC_FAMILY_VOICE_CLONING_ENABLED;

    const response = await callRoute();
    const body = await response.json();

    expect(response.status).toBe(404);
    expect(body.error).toContain("暂未开放");
    expect(mocks.requireAuthenticatedUser).not.toHaveBeenCalled();
    expect(mocks.getFamilyCharacter).not.toHaveBeenCalled();
  });

  it("requires explicit consent before touching storage", async () => {
    const response = await callRoute({
      sampleAudioPath: SAMPLE_PATH,
      sampleDurationSeconds: 20,
      consentConfirmed: false,
      consentVersion: FAMILY_VOICE_CONSENT_VERSION,
    });

    expect(response.status).toBe(400);
    expect(mocks.getFamilyCharacter).not.toHaveBeenCalled();
    expect(mocks.readMediaObject).not.toHaveBeenCalled();
  });

  it("rate limits repeated enrollment attempts and signals orphan cleanup", async () => {
    mocks.allowIpRequest.mockResolvedValue(false);

    const response = await callRoute();
    const body = await response.json();

    expect(response.status).toBe(429);
    expect(body.error).toContain("过于频繁");
    expect(body.cleanupSample).toBe(true);
    expect(mocks.getFamilyCharacter).not.toHaveBeenCalled();
    expect(mocks.readMediaObject).not.toHaveBeenCalled();
  });

  it("rejects paths outside the authenticated user's exact character folder", async () => {
    const response = await callRoute({
      sampleAudioPath: `${USER_ID}/${CHARACTER_ID}/nested/sample.wav`,
      sampleDurationSeconds: 20,
      consentConfirmed: true,
      consentVersion: FAMILY_VOICE_CONSENT_VERSION,
    });

    expect(response.status).toBe(400);
    expect(mocks.getFamilyCharacter).not.toHaveBeenCalled();
    expect(mocks.readMediaObject).not.toHaveBeenCalled();
  });

  it("allows only person characters", async () => {
    mocks.getFamilyCharacter.mockReturnValue(createCharacter({ kind: "pet" }));

    const response = await callRoute();
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.error).toContain("人物角色");
    expect(mocks.readMediaObject).not.toHaveBeenCalled();
  });

  it("rejects a MIME/extension mismatch before binding", async () => {
    mocks.readMediaObject.mockResolvedValue(mediaRead("audio/mpeg"));

    const response = await callRoute();

    expect(response.status).toBe(415);
    expect(mocks.bindFamilyVoiceSample).not.toHaveBeenCalled();
  });

  it("binds the validated sample with a single local write and no remote voice", async () => {
    const response = await callRoute();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, status: "ready" });
    expect(mocks.bindFamilyVoiceSample).toHaveBeenCalledWith({
      userId: USER_ID,
      characterId: CHARACTER_ID,
      sampleAudioPath: SAMPLE_PATH,
      sampleSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    expect(mocks.removeMediaObjects).not.toHaveBeenCalled();
  });

  it("rejects previously deployed clients that only confirmed the legacy consent", async () => {
    const response = await callRoute({
      sampleAudioPath: SAMPLE_PATH,
      sampleDurationSeconds: 20,
      consentConfirmed: true,
    });

    expect(response.status).toBe(400);
    expect(mocks.getFamilyCharacter).not.toHaveBeenCalled();
  });

  it("returns the ready status when a local binding exists", async () => {
    mocks.getFamilyCharacterVoiceRow.mockReturnValue(
      createVoiceRow({ status: "ready" }),
    );

    const response = await GET(
      new Request(`http://localhost/api/family/characters/${CHARACTER_ID}/voice`),
      { params: Promise.resolve({ id: CHARACTER_ID }) },
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, status: "ready" });
  });

  it("returns absent when no local binding exists", async () => {
    mocks.getFamilyCharacterVoiceRow.mockReturnValue(null);

    const response = await GET(
      new Request(`http://localhost/api/family/characters/${CHARACTER_ID}/voice`),
      { params: Promise.resolve({ id: CHARACTER_ID }) },
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, status: "absent" });
  });

  it("reuses a previously saved sample with renewed consent and re-binds locally", async () => {
    mocks.getFamilyCharacterVoiceRow.mockReturnValue(
      createVoiceRow({ sample_audio_path: SAMPLE_PATH }),
    );

    const response = await callRoute({
      sampleAudioPath: SAMPLE_PATH,
      sampleDurationSeconds: 20,
      consentConfirmed: true,
      consentVersion: FAMILY_VOICE_CONSENT_VERSION,
      reuseExisting: true,
    });

    expect(response.status).toBe(200);
    expect(mocks.bindFamilyVoiceSample).toHaveBeenCalledWith(
      expect.objectContaining({ sampleAudioPath: SAMPLE_PATH }),
    );
    expect(mocks.removeMediaObjects).not.toHaveBeenCalled();
  });

  it("keeps an existing recording when reauthorization names a stale sample", async () => {
    mocks.getFamilyCharacterVoiceRow.mockReturnValue(
      createVoiceRow({ sample_audio_path: `${USER_ID}/${CHARACTER_ID}/sample-old.wav` }),
    );

    const response = await callRoute({
      sampleAudioPath: SAMPLE_PATH,
      sampleDurationSeconds: 20,
      consentConfirmed: true,
      consentVersion: FAMILY_VOICE_CONSENT_VERSION,
      reuseExisting: true,
    });

    expect(response.status).toBe(409);
    expect(mocks.bindFamilyVoiceSample).not.toHaveBeenCalled();
    expect(mocks.removeMediaObjects).not.toHaveBeenCalled();
  });

  it("deletes the local voice binding", async () => {
    const response = await DELETE(
      new Request(`http://localhost/api/family/characters/${CHARACTER_ID}/voice`, {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: CHARACTER_ID }) },
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, status: "deleted" });
    expect(mocks.deleteFamilyVoice).toHaveBeenCalledWith(USER_ID, CHARACTER_ID);
  });

  it("returns absent when deleting a missing binding", async () => {
    mocks.deleteFamilyVoice.mockResolvedValue(false);

    const response = await DELETE(
      new Request(`http://localhost/api/family/characters/${CHARACTER_ID}/voice`, {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: CHARACTER_ID }) },
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, status: "absent" });
  });
});
