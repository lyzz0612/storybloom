import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

let dataRoot = "";

async function load() {
  vi.resetModules();
  const sqlite = await import("@/lib/db/sqlite");
  const password = await import("@/lib/auth/password");
  const users = await import("@/lib/auth/users");
  const session = await import("@/lib/auth/session");
  const quota = await import("@/lib/auth/quota");
  return { sqlite, password, users, session, quota };
}

function requestWithCookie(token: string | null) {
  return new Request("http://127.0.0.1/api/x", {
    headers: token ? { cookie: `other=1; sb_session=${token}` } : {},
  });
}

beforeEach(async () => {
  dataRoot = await mkdtemp(path.join(os.tmpdir(), "storybloom-auth-"));
  vi.stubEnv("STORYBLOOM_DATA_DIR", dataRoot);
  vi.stubEnv("STORYBLOOM_DB_PATH", path.join(dataRoot, "db", "test.sqlite"));
  vi.stubEnv("FREE_GENERATION_DAILY_LIMIT", "2");
});

afterEach(async () => {
  const sqlite = await import("@/lib/db/sqlite");
  sqlite.closeDatabase();
  vi.unstubAllEnvs();
  await rm(dataRoot, { recursive: true, force: true });
});

describe("password hashing", () => {
  it("verifies the right password and rejects others", async () => {
    const { password } = await load();
    const hash = await password.hashPassword("correct horse");
    expect(hash.startsWith("scrypt$16384$8$1$")).toBe(true);
    await expect(password.verifyPassword("correct horse", hash)).resolves.toBe(true);
    await expect(password.verifyPassword("wrong", hash)).resolves.toBe(false);
    await expect(password.verifyPassword("correct horse", "garbage")).resolves.toBe(false);
    expect(await password.hashPassword("same")).not.toBe(await password.hashPassword("same"));
  });
});

describe("users and sessions", () => {
  it("creates users with unique, case-insensitive usernames", async () => {
    const { users } = await load();
    await users.createUser({ username: "Mama", password: "secret1" });
    await expect(
      users.createUser({ username: "mama", password: "secret2" }),
    ).rejects.toThrow(users.UserInputError);
    await expect(
      users.createUser({ username: "a b", password: "secret2" }),
    ).rejects.toThrow(users.UserInputError);
    await expect(
      users.createUser({ username: "papa", password: "123" }),
    ).rejects.toThrow(users.UserInputError);
  });

  it("signs in, resolves the cookie, and signs out", async () => {
    const { users, session } = await load();
    const created = await users.createUser({ username: "mama", password: "secret1" });

    await expect(session.signIn("mama", "nope")).resolves.toBeNull();
    await expect(session.signIn("nobody", "secret1")).resolves.toBeNull();
    const result = await session.signIn("MAMA", "secret1");
    expect(result?.user.id).toBe(created.id);

    const user = await session.getAuthenticatedUser(requestWithCookie(result!.token));
    expect(user).toMatchObject({ id: created.id, username: "mama" });
    await expect(
      session.requireAuthenticatedUser(requestWithCookie(null)),
    ).rejects.toBeInstanceOf(session.AuthenticationError);

    session.signOut(result!.token);
    await expect(
      session.getAuthenticatedUser(requestWithCookie(result!.token)),
    ).resolves.toBeNull();
  });

  it("does not store the raw token", async () => {
    const { users, session, sqlite } = await load();
    await users.createUser({ username: "mama", password: "secret1" });
    const result = await session.signIn("mama", "secret1");
    const rows = sqlite.getDatabase().prepare("SELECT token_hash FROM sessions").all() as Array<{
      token_hash: string;
    }>;
    expect(rows).toHaveLength(1);
    expect(rows[0].token_hash).not.toContain(result!.token);
    expect(rows[0].token_hash).toMatch(/^[a-f0-9]{64}$/);
  });

  it("revokes existing sessions when a user is disabled or the password is reset", async () => {
    const { users, session } = await load();
    const created = await users.createUser({ username: "mama", password: "secret1" });
    const first = await session.signIn("mama", "secret1");

    users.setUserDisabled(created.id, true);
    await expect(
      session.getAuthenticatedUser(requestWithCookie(first!.token)),
    ).resolves.toBeNull();
    await expect(session.signIn("mama", "secret1")).resolves.toBeNull();

    users.setUserDisabled(created.id, false);
    const second = await session.signIn("mama", "secret1");
    await users.resetUserPassword(created.id, "secret2");
    await expect(
      session.getAuthenticatedUser(requestWithCookie(second!.token)),
    ).resolves.toBeNull();
    await expect(session.signIn("mama", "secret1")).resolves.toBeNull();
    await expect(session.signIn("mama", "secret2")).resolves.not.toBeNull();
  });

  it("rejects an expired session", async () => {
    const { users, session, sqlite } = await load();
    await users.createUser({ username: "mama", password: "secret1" });
    const result = await session.signIn("mama", "secret1");
    sqlite
      .getDatabase()
      .prepare("UPDATE sessions SET expires_at = ?")
      .run(new Date(Date.now() - 1000).toISOString());
    await expect(
      session.getAuthenticatedUser(requestWithCookie(result!.token)),
    ).resolves.toBeNull();
  });
});

describe("per-user quota", () => {
  it("counts each user separately and honours a per-user limit", async () => {
    const { users, quota } = await load();
    const a = await users.createUser({ username: "a1", password: "secret1" });
    const b = await users.createUser({ username: "b1", password: "secret1", dailyLimit: 1 });
    const userA = { id: a.id, dailyLimit: null };
    const userB = { id: b.id, dailyLimit: 1 };

    expect(quota.reserveGeneration(userA).success).toBe(true);
    expect(quota.reserveGeneration(userA).success).toBe(true);
    expect(quota.reserveGeneration(userA).success).toBe(false);

    expect(quota.reserveGeneration(userB).success).toBe(true);
    expect(quota.reserveGeneration(userB).success).toBe(false);
    expect(quota.getRemainingGenerations(userA)).toEqual({ limit: 2, used: 2, remaining: 0 });
  });

  it("gives a reservation back once on release", async () => {
    const { users, quota } = await load();
    const a = await users.createUser({ username: "a1", password: "secret1" });
    const user = { id: a.id, dailyLimit: null };
    const reservation = quota.reserveGeneration(user);
    await reservation.release();
    await reservation.release();
    expect(quota.getRemainingGenerations(user).used).toBe(0);
  });

  it("shares one daily counter across story, illustration and narration", async () => {
    const { users, quota } = await load();
    const a = await users.createUser({ username: "a1", password: "secret1", dailyLimit: 3 });
    const user = { id: a.id, dailyLimit: 3 };

    const story = quota.reserveGeneration(user);
    const illustrations = quota.reserveGeneration(user, {
      scope: quota.quotaScopes.storyIllustrations("story-1"),
    });
    const narration = quota.reserveGeneration(user, {
      scope: quota.quotaScopes.narration,
    });
    expect([story.success, illustrations.success, narration.success]).toEqual([
      true,
      true,
      true,
    ]);
    expect(quota.getRemainingGenerations(user)).toEqual({ limit: 3, used: 3, remaining: 0 });

    // The shared counter is exhausted: every entry is rejected from now on.
    expect(quota.reserveGeneration(user).success).toBe(false);
    expect(
      quota.reserveGeneration(user, {
        scope: quota.quotaScopes.storyIllustrations("story-2"),
      }).success,
    ).toBe(false);
  });

  it("charges a scoped entry once per day, even after the quota is used up", async () => {
    const { users, quota } = await load();
    const a = await users.createUser({ username: "a1", password: "secret1", dailyLimit: 1 });
    const user = { id: a.id, dailyLimit: 1 };
    const scope = quota.quotaScopes.draftEditing("draft-1");

    const first = quota.reserveGeneration(user, { scope });
    expect(first).toMatchObject({ success: true, charged: true, remaining: 0 });

    // A second page of the same draft joins the charge already paid today.
    const second = quota.reserveGeneration(user, { scope });
    expect(second).toMatchObject({ success: true, charged: false, remaining: 0 });
    expect(quota.getRemainingGenerations(user).used).toBe(1);

    // Another draft needs a fresh charge, which the quota no longer allows.
    expect(
      quota.reserveGeneration(user, {
        scope: quota.quotaScopes.draftEditing("draft-2"),
      }).success,
    ).toBe(false);
  });

  it("refunds a scoped charge on release so a retry charges again", async () => {
    const { users, quota } = await load();
    const a = await users.createUser({ username: "a1", password: "secret1", dailyLimit: 1 });
    const user = { id: a.id, dailyLimit: 1 };
    const scope = quota.quotaScopes.storyIllustrations("story-1");

    const failed = quota.reserveGeneration(user, { scope });
    await failed.release();
    expect(quota.getRemainingGenerations(user).used).toBe(0);

    const retry = quota.reserveGeneration(user, { scope });
    expect(retry).toMatchObject({ success: true, charged: true });
  });

  it("reserves by user id for routes that only carry the id", async () => {
    const { users, quota } = await load();
    const a = await users.createUser({ username: "a1", password: "secret1", dailyLimit: 0 });
    expect(
      quota.reserveGenerationForUser(a.id, {
        scope: quota.quotaScopes.narration,
      }).success,
    ).toBe(false);
    expect(quota.reserveGenerationForUser("missing-user").success).toBe(false);
  });
});