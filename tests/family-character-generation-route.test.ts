import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAuthenticatedUser: vi.fn(),
  getFamilyCharacter: vi.fn(),
  claimCanonicalGeneration: vi.fn(),
  finishCanonicalGeneration: vi.fn(),
  readMediaObject: vi.fn(),
  writeMediaObject: vi.fn(),
  generateReferenceImage: vi.fn(),
}));

vi.mock("@/lib/auth/session", () => ({
  AuthenticationError: class AuthenticationError extends Error {},
  requireAuthenticatedUser: mocks.requireAuthenticatedUser,
}));

vi.mock("@/lib/family/family-store", () => ({
  getFamilyCharacter: mocks.getFamilyCharacter,
  claimCanonicalGeneration: mocks.claimCanonicalGeneration,
  finishCanonicalGeneration: mocks.finishCanonicalGeneration,
}));

vi.mock("@/lib/media/media-store", () => ({
  readMediaObject: mocks.readMediaObject,
  writeMediaObject: mocks.writeMediaObject,
}));

vi.mock("@/lib/image-generator", () => ({
  generateReferenceImage: mocks.generateReferenceImage,
}));

import { POST } from "@/app/api/family/characters/[id]/generate/route";

const CHARACTER_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";
const MAX_GENERATIONS = 5;

function createCharacter(overrides: Record<string, unknown> = {}) {
  return {
    id: CHARACTER_ID,
    user_id: USER_ID,
    display_name: "童童",
    relationship: "孩子",
    kind: "person",
    description: "",
    source_photo_path: `${USER_ID}/${CHARACTER_ID}/source.webp`,
    cartoonize: true,
    canonical_generation_count: 0,
    status: "source_uploaded",
    ...overrides,
  };
}

async function callRoute() {
  return POST(
    new Request(`http://localhost/api/family/characters/${CHARACTER_ID}/generate`, {
      method: "POST",
    }),
    { params: Promise.resolve({ id: CHARACTER_ID }) },
  );
}

describe("family character generation route limits", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAuthenticatedUser.mockResolvedValue({ id: USER_ID });
    mocks.getFamilyCharacter.mockReturnValue(createCharacter());
    mocks.claimCanonicalGeneration.mockReturnValue(1);
    mocks.readMediaObject.mockResolvedValue({
      data: Buffer.from("source"),
      contentType: "image/webp",
      byteSize: 6,
      relativePath: `${USER_ID}/${CHARACTER_ID}/source.webp`,
    });
    mocks.writeMediaObject.mockResolvedValue(undefined);
    mocks.generateReferenceImage.mockResolvedValue(
      "data:image/png;base64,aW1hZ2U=",
    );
  });

  it("rejects a sixth cartoon generation before calling the provider", async () => {
    mocks.getFamilyCharacter.mockReturnValue(
      createCharacter({ canonical_generation_count: 5 }),
    );

    const response = await callRoute();
    const body = await response.json();

    expect(response.status).toBe(429);
    expect(body.error).toContain("用完 5 次");
    expect(mocks.generateReferenceImage).not.toHaveBeenCalled();
  });

  it("does not generate when the character keeps the real photo", async () => {
    mocks.getFamilyCharacter.mockReturnValue(createCharacter({ cartoonize: false }));

    const response = await callRoute();
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.error).toContain("开启卡通化");
    expect(mocks.generateReferenceImage).not.toHaveBeenCalled();
  });

  it.each(["孩子", "爸爸"])("claims one attempt and preserves the age of the selected %s", async (relationship) => {
    mocks.getFamilyCharacter.mockReturnValue(
      createCharacter({
        canonical_generation_count: 0,
        relationship,
        display_name: relationship === "爸爸" ? "童童爸" : "童童",
        description:
          relationship === "爸爸"
            ? "童童爸，爸爸，4-5 岁年龄感，保持日常发型、脸型和显著特征，穿舒适简洁的绘本服装"
            : "五岁孩子",
      }),
    );

    const response = await callRoute();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.generationCount).toBe(1);
    expect(body.remainingGenerations).toBe(4);
    expect(mocks.claimCanonicalGeneration).toHaveBeenCalledWith(
      USER_ID,
      CHARACTER_ID,
      0,
      MAX_GENERATIONS,
    );
    expect(mocks.generateReferenceImage).toHaveBeenCalledOnce();
    if (relationship === "爸爸") {
      const prompt = mocks.generateReferenceImage.mock.calls[0][0].prompt;
      expect(prompt).toContain("ADULT IDENTITY LOCK");
      expect(prompt).not.toContain("4-5 岁年龄感");
    }
    expect(mocks.finishCanonicalGeneration).toHaveBeenCalledWith(
      USER_ID,
      CHARACTER_ID,
      expect.objectContaining({ ok: true, crop: { x: 50, y: 50, zoom: 1 } }),
    );
  });

  it("returns the claimed generation when the image model fails", async () => {
    mocks.generateReferenceImage.mockRejectedValue(
      new Error("provider unavailable"),
    );

    const response = await callRoute();

    expect(response.status).toBe(500);
    expect(mocks.finishCanonicalGeneration).toHaveBeenCalledWith(
      USER_ID,
      CHARACTER_ID,
      expect.objectContaining({ ok: false, generationCount: 0 }),
    );
  });
});
