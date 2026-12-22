import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAuthenticatedUser: vi.fn(),
  listFamilyCharacters: vi.fn(),
  listCharacterGroups: vi.fn(),
  getFamilyCharacter: vi.fn(),
  deleteFamilyCharacter: vi.fn(),
  deleteFamilyVoice: vi.fn(),
}));

vi.mock("@/lib/auth/session", () => ({
  AuthenticationError: class AuthenticationError extends Error {},
  requireAuthenticatedUser: mocks.requireAuthenticatedUser,
}));

vi.mock("@/lib/family/family-store", () => ({
  deleteFamilyCharacter: mocks.deleteFamilyCharacter,
  familyPhotoUrls: vi.fn(() => ({})),
  getFamilyCharacter: mocks.getFamilyCharacter,
  listCharacterGroups: mocks.listCharacterGroups,
  listFamilyCharacters: mocks.listFamilyCharacters,
  upsertFamilyCharacter: vi.fn(),
}));

vi.mock("@/lib/family/family-voice-store", () => ({
  deleteFamilyVoice: mocks.deleteFamilyVoice,
  listFamilyCharacterVoiceRows: vi.fn(() => []),
}));

import { DELETE } from "@/app/api/family/characters/route";

const USER = "11111111-1111-4111-8111-111111111111";
const GROUP = "22222222-2222-4222-8222-222222222222";

function request(body: unknown) {
  return new Request("http://localhost/api/family/characters", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("batch delete presets", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAuthenticatedUser.mockResolvedValue({ id: USER });
    mocks.getFamilyCharacter.mockImplementation((_userId: string, id: string) => (
      id.startsWith("owned") ? { id } : null
    ));
    mocks.deleteFamilyCharacter.mockResolvedValue(true);
    mocks.deleteFamilyVoice.mockResolvedValue(false);
  });

  it("deletes every preset filed in a group", async () => {
    mocks.listCharacterGroups.mockReturnValue([{ id: GROUP, name: "恐龙故事", character_count: 2 }]);
    mocks.listFamilyCharacters.mockReturnValue([
      { id: "owned-one", group_id: GROUP },
      { id: "owned-two", group_id: GROUP },
      { id: "owned-other", group_id: null },
    ]);

    const response = await DELETE(request({ groupId: GROUP }));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.deleted).toBe(2);
    expect(mocks.deleteFamilyVoice.mock.calls.map(call => call[1])).toEqual([
      "owned-one",
      "owned-two",
    ]);
    expect(mocks.deleteFamilyCharacter.mock.calls.map(call => call[1])).toEqual([
      "owned-one",
      "owned-two",
    ]);
  });

  it("rejects a group that does not belong to the user", async () => {
    mocks.listCharacterGroups.mockReturnValue([]);

    const response = await DELETE(request({ groupId: GROUP }));

    expect(response.status).toBe(404);
    expect(mocks.deleteFamilyCharacter).not.toHaveBeenCalled();
  });

  it("accepts explicit ids", async () => {
    const response = await DELETE(request({ ids: ["owned-one", "missing-one"] }));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ deleted: 1 });
  });
});
