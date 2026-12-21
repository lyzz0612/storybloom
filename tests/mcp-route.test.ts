import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

let dataRoot = "";

async function rpc(key: string, method: string, params?: unknown, id = 1) {
  const { POST } = await import("@/app/api/mcp/route");
  return POST(new Request("http://localhost/api/mcp", {
    method: "POST",
    headers: {
      authorization: `Bearer ${key}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method,
      ...(params === undefined ? {} : { params }),
    }),
  }));
}

async function body(response: Response) {
  const text = await response.text();
  try { return JSON.parse(text); } catch { throw new Error(`non-JSON MCP response: ${text}`); }
}

beforeEach(async () => {
  dataRoot = await mkdtemp(path.join(os.tmpdir(), "storybloom-mcp-route-"));
  vi.stubEnv("STORYBLOOM_DATA_DIR", dataRoot);
  vi.stubEnv("STORYBLOOM_DB_PATH", path.join(dataRoot, "db", "test.sqlite"));
  vi.stubEnv("STORYBLOOM_MASTER_KEY", "test-master-key-with-enough-entropy");
  vi.stubEnv("ADMIN_PASSWORD", "admin-secret");
  vi.stubEnv("ADMIN_COOKIE_SECRET", "admin-cookie-secret");
  vi.resetModules();
});

afterEach(async () => {
  const sqlite = await import("@/lib/db/sqlite");
  sqlite.closeDatabase();
  vi.unstubAllEnvs();
  await rm(dataRoot, { recursive: true, force: true });
});

describe("Streamable HTTP MCP route", () => {
  it("initializes and lists exactly five user tools or four admin tools", async () => {
    const users = await import("@/lib/auth/users");
    const credentials = await import("@/lib/mcp/credential-store");
    const user = await users.createUser({ username: "mama", password: "secret1" });
    const userKey = credentials.rotateMcpCredential("user", user.id).key!;
    const adminKey = credentials.rotateMcpCredential("admin").key!;

    const initialized = await rpc(userKey, "initialize", {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "vitest", version: "1.0.0" },
    });
    expect(initialized.status).toBe(200);
    expect(initialized.headers.get("cache-control")).toContain("no-store");
    expect((await body(initialized)).result.serverInfo.name).toBe("storybloom");

    const userTools = await body(await rpc(userKey, "tools/list", {}, 2));
    expect(userTools.result.tools.map((tool: { name: string }) => tool.name)).toEqual([
      "account", "creation", "draft", "book", "character",
    ]);
    const adminTools = await body(await rpc(adminKey, "tools/list", {}, 3));
    expect(adminTools.result.tools.map((tool: { name: string }) => tool.name)).toEqual([
      "admin_user", "admin_config", "admin_design", "admin_audit",
    ]);
  });

  it("executes aggregated commands and exposes role-scoped resources", async () => {
    const users = await import("@/lib/auth/users");
    const credentials = await import("@/lib/mcp/credential-store");
    const user = await users.createUser({ username: "mama", password: "secret1" });
    const key = credentials.rotateMcpCredential("user", user.id).key!;

    const called = await body(await rpc(key, "tools/call", {
      name: "account",
      arguments: { cmd: "me", input: {} },
    }));
    expect(called.result.isError).not.toBe(true);
    const result = JSON.parse(called.result.content[0].text);
    expect(result.user).toMatchObject({ id: user.id, username: "mama" });

    const described = await body(await rpc(key, "tools/call", {
      name: "draft",
      arguments: { cmd: "describe" },
    }));
    const commands = JSON.parse(described.result.content[0].text).commands;
    expect(commands.map((command: { cmd: string }) => command.cmd)).toEqual(expect.arrayContaining([
      "add_page", "update_page", "move_page", "delete_page", "generate_board",
      "generate_illustration", "get_task", "restore", "publish",
    ]));
    expect(commands.find((command: { cmd: string }) => command.cmd === "delete").confirmation).toBe("DELETE_DRAFT");

    const resources = await body(await rpc(key, "resources/templates/list", {}, 4));
    expect(resources.result.resourceTemplates.map((item: { name: string }) => item.name)).toEqual([
      "private-media", "book-export",
    ]);
  });

  it("reads only media owned by the current user", async () => {
    const users = await import("@/lib/auth/users");
    const credentials = await import("@/lib/mcp/credential-store");
    const media = await import("@/lib/media/media-store");
    const user = await users.createUser({ username: "mama", password: "secret1" });
    const other = await users.createUser({ username: "papa", password: "secret1" });
    const key = credentials.rotateMcpCredential("user", user.id).key!;
    await media.writeMediaObject({
      bucket: "drafts",
      path: `${user.id}/draft/page.webp`,
      data: Buffer.from("owned-image"),
      contentType: "image/webp",
    });
    await media.writeMediaObject({
      bucket: "drafts",
      path: `${other.id}/draft/page.webp`,
      data: Buffer.from("other-image"),
      contentType: "image/webp",
    });

    const listed = await body(await rpc(key, "resources/list", {}, 5));
    expect(listed.result.resources.map((item: { uri: string }) => item.uri)).toEqual([
      `storybloom://media/drafts/${user.id}/draft/page.webp`,
    ]);
    const owned = await body(await rpc(key, "resources/read", {
      uri: `storybloom://media/drafts/${user.id}/draft/page.webp`,
    }, 6));
    expect(Buffer.from(owned.result.contents[0].blob, "base64").toString()).toBe("owned-image");

    const forbidden = await body(await rpc(key, "resources/read", {
      uri: `storybloom://media/drafts/${other.id}/draft/page.webp`,
    }, 7));
    expect(forbidden.error).toBeDefined();
    expect(forbidden.result).toBeUndefined();
  });

  it("masks administrator secrets and rejects cross-role tool calls", async () => {
    const users = await import("@/lib/auth/users");
    const credentials = await import("@/lib/mcp/credential-store");
    const settings = await import("@/lib/admin/app-settings");
    const user = await users.createUser({ username: "mama", password: "secret1" });
    const userKey = credentials.rotateMcpCredential("user", user.id).key!;
    const adminKey = credentials.rotateMcpCredential("admin").key!;
    settings.saveSettings({ CPA_API_KEY: "raw-secret-that-must-not-leak" });

    const response = await body(await rpc(adminKey, "tools/call", {
      name: "admin_config",
      arguments: { cmd: "settingsList", input: { group: "text" } },
    }));
    expect(response.result.isError).not.toBe(true);
    expect(response.result.content[0].text).not.toContain("raw-secret-that-must-not-leak");
    expect(response.result.content[0].text).toContain("masked");

    const crossRole = await body(await rpc(userKey, "tools/call", {
      name: "admin_user",
      arguments: { cmd: "list", input: {} },
    }));
    expect(crossRole.error || crossRole.result?.isError).toBeTruthy();
    expect(JSON.stringify(crossRole)).not.toContain("passwordHash");
  });

  it("rejects missing and rotated keys", async () => {
    const users = await import("@/lib/auth/users");
    const credentials = await import("@/lib/mcp/credential-store");
    const user = await users.createUser({ username: "mama", password: "secret1" });
    const oldKey = credentials.rotateMcpCredential("user", user.id).key!;
    credentials.rotateMcpCredential("user", user.id);
    expect((await rpc(oldKey, "tools/list", {})).status).toBe(401);

    const { POST } = await import("@/app/api/mcp/route");
    const anonymous = await POST(new Request("http://localhost/api/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    }));
    expect(anonymous.status).toBe(401);
  });
});
