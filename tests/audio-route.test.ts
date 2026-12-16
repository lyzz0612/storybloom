import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  checkAudioRateLimit: vi.fn(),
  hasNarrationAudio: vi.fn(),
  prepareNarrationAudio: vi.fn(),
  reserveGeneration: vi.fn(),
  requireAuthenticatedUser: vi.fn(),
}));

vi.mock("@/lib/auth/require-user-response", () => ({
  rejectAnonymous: async () => null,
}));

vi.mock("@/lib/auth/session", () => ({
  AuthenticationError: class AuthenticationError extends Error {},
  requireAuthenticatedUser: (...args: unknown[]) =>
    mocks.requireAuthenticatedUser(...args),
}));

vi.mock("@/lib/audio-rate-limit", () => ({
  checkAudioRateLimit: (...args: unknown[]) => mocks.checkAudioRateLimit(...args),
}));

vi.mock("@/lib/family-character-voice-server", () => ({
  FamilyCharacterVoiceError: class FamilyCharacterVoiceError extends Error {
    readonly status = 409;
  },
  getFamilyCharacterVoiceForNarration: vi.fn(),
}));

vi.mock("@/lib/narration-audio-server", () => ({
  ALLOWED_TTS_MODELS: ["qwen-audio-3.0-tts-plus"],
  ALLOWED_TTS_VOICES: ["Cherry"],
  NARRATION_FORMATS: ["mp3", "wav"],
  NARRATION_MODES: ["zh", "en", "zh-en"],
  NarrationAudioError: class NarrationAudioError extends Error {
    readonly status = 422;
  },
  hasNarrationAudio: (...args: unknown[]) => mocks.hasNarrationAudio(...args),
  prepareNarrationAudio: (...args: unknown[]) => mocks.prepareNarrationAudio(...args),
  resolveNarrationRequest: async (input: { text?: string; mode?: string }) => ({
    text: input.text,
    textSource: "text",
    mode: input.mode ?? "zh",
    model: "qwen-audio-3.0-tts-plus",
    voice: "Cherry",
    publicVoice: "Cherry",
    format: "mp3",
    sampleRate: 24_000,
    cacheKey: "cache-key-1",
  }),
}));

vi.mock("@/lib/auth/quota", () => ({
  QUOTA_EXHAUSTED_MESSAGE: (limit: number) =>
    `今日生成额度（${limit} 次）已用完，请明天再试。`,
  reserveGeneration: (...args: unknown[]) => mocks.reserveGeneration(...args),
}));

import { NextRequest } from "next/server";

import { POST } from "@/app/api/audio/route";

function createRequest() {
  return new NextRequest("http://localhost/api/audio", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: "童童把玩具收好了。", mode: "zh" }),
  });
}

const successReservation = () => ({
  success: true,
  limit: 3,
  remaining: 2,
  release: vi.fn().mockResolvedValue(undefined),
});

describe("audio route quota", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.checkAudioRateLimit.mockResolvedValue({ success: true, retryAfterSeconds: 0 });
    mocks.requireAuthenticatedUser.mockResolvedValue({
      id: "user-1",
      username: "mama",
      displayName: null,
      dailyLimit: null,
    });
    mocks.hasNarrationAudio.mockResolvedValue(false);
    mocks.reserveGeneration.mockReturnValue(successReservation());
    mocks.prepareNarrationAudio.mockResolvedValue({ audioUrl: "/api/media/x.mp3", cached: false });
  });

  it("charges the shared daily quota before synthesising", async () => {
    const response = await POST(createRequest());

    expect(response.status).toBe(200);
    expect(mocks.reserveGeneration).toHaveBeenCalledWith(
      expect.objectContaining({ id: "user-1" }),
    );
    expect(mocks.prepareNarrationAudio).toHaveBeenCalled();
  });

  it("rejects with 429 once the shared quota is used up", async () => {
    mocks.reserveGeneration.mockReturnValue({
      success: false,
      limit: 3,
      remaining: 0,
      release: vi.fn(),
    });

    const response = await POST(createRequest());

    expect(response.status).toBe(429);
    await expect(response.json()).resolves.toMatchObject({
      error: expect.stringContaining("额度"),
    });
    expect(mocks.prepareNarrationAudio).not.toHaveBeenCalled();
  });

  it("synthesises without a cap when the account is unlimited (limit 0)", async () => {
    mocks.reserveGeneration.mockReturnValue({
      success: true,
      limit: 0,
      remaining: null,
      release: vi.fn().mockResolvedValue(undefined),
    });

    const response = await POST(createRequest());

    expect(response.status).toBe(200);
    expect(mocks.prepareNarrationAudio).toHaveBeenCalled();
  });

  it("does not charge narration that is already cached on disk", async () => {
    mocks.hasNarrationAudio.mockResolvedValue(true);
    mocks.prepareNarrationAudio.mockResolvedValue({ audioUrl: "/api/media/x.mp3", cached: true });

    const response = await POST(createRequest());

    expect(response.status).toBe(200);
    expect(mocks.reserveGeneration).not.toHaveBeenCalled();
  });

  it("refunds the charge when a failed synthesis never reaches the user", async () => {
    const reservation = successReservation();
    mocks.reserveGeneration.mockReturnValue(reservation);
    mocks.prepareNarrationAudio.mockRejectedValue(new Error("tts exploded"));

    const response = await POST(createRequest());

    expect(response.status).toBe(500);
    expect(reservation.release).toHaveBeenCalledTimes(1);
  });
});
