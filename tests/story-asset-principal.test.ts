import { describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ user: null as null | { id: string } }));

vi.mock("@/lib/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/session")>()),
  getAuthenticatedUser: async () =>
    auth.user
      ? { ...auth.user, username: "u", displayName: null, dailyLimit: null }
      : null,
}));

import {
  StoryAssetPrincipalConfigurationError,
  createUserStoryAssetPrincipal,
  isOpaqueStoryAssetPrincipalId,
  resolveStoryAssetRequestPrincipal,
} from "@/lib/story-asset-principal";
import { AuthenticationError } from "@/lib/auth/session";

describe("story asset principal", () => {
  it("derives a stable opaque principal from the user id", () => {
    const first = createUserStoryAssetPrincipal("user-1");
    expect(first.type).toBe("user");
    expect(isOpaqueStoryAssetPrincipalId(first.id)).toBe(true);
    expect(first.id).not.toContain("user-1");
    expect(createUserStoryAssetPrincipal("user-1")).toEqual(first);
    expect(createUserStoryAssetPrincipal("user-2").id).not.toBe(first.id);
  });

  it("resolves the signed-in user's principal for every role", async () => {
    auth.user = { id: "user-1" };
    const resolved = await resolveStoryAssetRequestPrincipal(
      new Request("http://127.0.0.1/"),
    );
    const expected = createUserStoryAssetPrincipal("user-1");
    expect(resolved.principal).toEqual(expected);
    expect(resolved.anonymousPrincipal).toEqual(expected);
    expect(resolved.userPrincipal).toEqual(expected);
    expect(resolved.createdAnonymousSession).toBe(false);
  });

  it("refuses to resolve a principal without a signed-in user", async () => {
    auth.user = null;
    const attempt = resolveStoryAssetRequestPrincipal(new Request("http://127.0.0.1/"));
    await expect(attempt).rejects.toBeInstanceOf(StoryAssetPrincipalConfigurationError);
    await expect(attempt).rejects.toBeInstanceOf(AuthenticationError);
  });
});