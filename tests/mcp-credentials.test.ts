import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

let dataRoot = "";

async function load() {
  vi.resetModules();
  const users = await import("@/lib/auth/users");
  const sqlite = await import("@/lib/db/sqlite");
  const credentials = await import("@/lib/mcp/credential-store");
  return { users, sqlite, credentials };
}

function authorized(key: string) {
  return new Request("http://localhost/api/mcp", { headers: { authorization: `Bearer ${key}` } });
}

beforeEach(async () => {
  dataRoot = await mkdtemp(path.join(os.tmpdir(), "storybloom-mcp-credentials-"));
  vi.stubEnv("STORYBLOOM_DATA_DIR", dataRoot);
  vi.stubEnv("STORYBLOOM_DB_PATH", path.join(dataRoot, "db", "test.sqlite"));
  vi.stubEnv("STORYBLOOM_MASTER_KEY", "test-master-key-with-enough-entropy");
  vi.stubEnv("ADMIN_PASSWORD", "admin-secret");
  vi.stubEnv("ADMIN_COOKIE_SECRET", "admin-cookie-secret");
});

afterEach(async () => {
  const sqlite = await import("@/lib/db/sqlite");
  sqlite.closeDatabase();
  vi.unstubAllEnvs();
  await rm(dataRoot, { recursive: true, force: true });
});

describe("MCP credentials", () => {
  it("encrypts revealable keys, authenticates by hash and revokes on rotation", async () => {
    const { users, sqlite, credentials } = await load();
    const user = await users.createUser({ username: "mama", password: "secret1" });
    const first = credentials.rotateMcpCredential("user", user.id);
    expect(first.key).toMatch(/^sbmcp_[A-Za-z0-9_-]{43}$/);
    expect(credentials.getMcpCredential("user", user.id)?.key).toBeUndefined();
    expect(credentials.getMcpCredential("user", user.id, true)?.key).toBe(first.key);
    expect(credentials.resolveMcpPrincipal(authorized(first.key!))).toMatchObject({
      role: "user",
      user: { id: user.id, username: "mama" },
    });

    const row = sqlite.getDatabase().prepare("SELECT * FROM mcp_credentials").get() as {
      token_hash: string;
      token_ciphertext: string;
    };
    expect(row.token_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(row.token_ciphertext).not.toContain(first.key!);

    const second = credentials.rotateMcpCredential("user", user.id);
    expect(credentials.resolveMcpPrincipal(authorized(first.key!))).toBeNull();
    expect(credentials.resolveMcpPrincipal(authorized(second.key!))).toMatchObject({ role: "user" });
  });

  it("rejects disabled/deleted users and keeps admin credentials separate", async () => {
    const { users, credentials } = await load();
    const user = await users.createUser({ username: "mama", password: "secret1" });
    const userKey = credentials.rotateMcpCredential("user", user.id).key!;
    const adminKey = credentials.rotateMcpCredential("admin").key!;
    expect(credentials.resolveMcpPrincipal(authorized(userKey))).toMatchObject({ role: "user" });
    expect(credentials.resolveMcpPrincipal(authorized(adminKey))).toEqual({ role: "admin" });

    users.setUserDisabled(user.id, true);
    expect(credentials.resolveMcpPrincipal(authorized(userKey))).toBeNull();
    expect(credentials.resolveMcpPrincipal(authorized(adminKey))).toEqual({ role: "admin" });

    users.setUserDisabled(user.id, false);
    await users.deleteUser(user.id);
    expect(credentials.resolveMcpPrincipal(authorized(userKey))).toBeNull();
    expect(credentials.getMcpCredential("user", user.id)).toBeNull();
  });

  it("does not authenticate an admin key when admin access is unconfigured", async () => {
    const { credentials } = await load();
    const adminKey = credentials.rotateMcpCredential("admin").key!;
    vi.stubEnv("ADMIN_PASSWORD", "");
    expect(credentials.resolveMcpPrincipal(authorized(adminKey))).toBeNull();
  });
});
