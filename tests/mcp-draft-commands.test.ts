import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { executeMcpCommand } from "@/lib/mcp/command-registry";
import type { McpPrincipal } from "@/lib/mcp/credential-store";
import { draftTool } from "@/lib/mcp/tools/draft";

vi.mock("@/lib/story-character-recognition", () => ({
  recognizeStoryCharacters: vi.fn(async () => []),
}));

let dataRoot = "";
let principal: McpPrincipal;

async function call(cmd: string, input: Record<string, unknown> = {}) {
  const result = await executeMcpCommand(draftTool, principal, { cmd, input });
  const text = result.content[0];
  if (text?.type !== "text") throw new Error("missing text result");
  return { result, data: result.isError ? text.text : JSON.parse(text.text) };
}

beforeEach(async () => {
  dataRoot = await mkdtemp(path.join(os.tmpdir(), "storybloom-mcp-drafts-"));
  vi.stubEnv("STORYBLOOM_DATA_DIR", dataRoot);
  vi.stubEnv("STORYBLOOM_DB_PATH", path.join(dataRoot, "db", "test.sqlite"));
  vi.stubEnv("STORYBLOOM_MASTER_KEY", "test-master-key-with-enough-entropy");
  const users = await import("@/lib/auth/users");
  const user = await users.createUser({ username: "mama", password: "secret1" });
  principal = {
    role: "user",
    user: { id: user.id, username: user.username, displayName: null, dailyLimit: null },
  };
});

afterEach(async () => {
  const sqlite = await import("@/lib/db/sqlite");
  sqlite.closeDatabase();
  vi.unstubAllEnvs();
  await rm(dataRoot, { recursive: true, force: true });
});

describe("draft MCP commands", () => {
  it("edits, reorders, snapshots and restores server-owned pages", async () => {
    const created = await call("create", { title: "测试", innerTexts: ["甲", "乙"] });
    expect(created.result.isError).not.toBe(true);
    const draftId = created.data.draft.id as string;
    const initialPages = created.data.draft.revisions.at(-1).pages;

    const added = await call("add_page", { draftId, page: 2, text: "新页", description: "描述" });
    const addedPage = added.data.draft.revisions.at(-1).pages[2];
    expect(addedPage).toMatchObject({ kind: "inner", page: 2, text: "新页", characterIds: [], imageStatus: "empty" });
    expect(added.data.draft.revisions.at(-1).pages.map((page: { page: number }) => page.page)).toEqual([0, 1, 2, 3, 4]);

    const updated = await call("update_page", { draftId, pageId: addedPage.id, text: "改后的新页" });
    expect(updated.data.draft.revisions.at(-1).pages[2].text).toBe("改后的新页");
    expect(updated.data.draft.revisions.at(-1).pages[2].imageUrl).toBe(addedPage.imageUrl);

    const moved = await call("move_page", { draftId, pageId: addedPage.id, toPage: 1 });
    expect(moved.data.draft.revisions.at(-1).pages[1].id).toBe(addedPage.id);
    expect(moved.data.draft.revisions.at(-1).pages.map((page: { page: number }) => page.page)).toEqual([0, 1, 2, 3, 4]);

    await call("snapshot", { draftId });
    const revised = await call("update_page", { draftId, pageId: addedPage.id, text: "快照后的修改" });
    expect(revised.data.draft.revisions).toHaveLength(2);
    const restored = await call("restore", { draftId, revision: 1 });
    expect(restored.data.draft.revisions).toHaveLength(3);
    expect(restored.data.draft.revisions.at(-1).pages[1].text).toBe("改后的新页");
    expect(initialPages).toHaveLength(4);
  });

  it("sets the cast used by each page", async () => {
    const created = await call("create", { innerTexts: ["小满和妈妈出门。"] });
    const draftId = created.data.draft.id as string;
    const pageId = created.data.draft.revisions.at(-1).pages[1].id as string;
    const cast = await call("set_characters", {
      draftId,
      characters: Array.from({ length: 8 }, (_, index) => ({ name: `角色${index}`, role: "other" })),
    });
    const ids = cast.data.draft.characters.map((character: { id: string }) => character.id);
    expect(ids).toHaveLength(8);

    const updated = await call("update_page", { draftId, pageId, characterIds: ids });
    expect(updated.data.draft.revisions.at(-1).pages[1].characterIds).toEqual(ids);
    expect((await call("update_page", { draftId, pageId, characterIds: ["missing"] })).result.isError).toBe(true);
  });

  it("requires dangerous confirmation and preserves ownership checks", async () => {
    const created = await call("create", { innerTexts: ["甲", "乙"] });
    const draftId = created.data.draft.id as string;
    const pageId = created.data.draft.revisions.at(-1).pages[1].id as string;

    expect((await call("delete_page", { draftId, pageId })).result.isError).toBe(true);
    const deletedPage = await call("delete_page", {
      draftId,
      pageId,
      confirmation: "DELETE_DRAFT_PAGE",
    });
    expect(deletedPage.data.draft.revisions.at(-1).pageCount).toBe(1);

    expect((await call("delete", { draftId })).result.isError).toBe(true);
    expect((await call("get", { draftId })).result.isError).not.toBe(true);
    expect((await call("delete", { draftId, confirmation: "DELETE_DRAFT" })).result.isError).not.toBe(true);
    expect((await call("get", { draftId })).result.isError).toBe(true);
  });

  it("does not accept client-managed page images or another user's draft", async () => {
    const created = await call("create", { innerTexts: ["甲"] });
    const draftId = created.data.draft.id as string;
    const pageId = created.data.draft.revisions.at(-1).pages[1].id as string;
    const injected = await call("update_page", {
      draftId,
      pageId,
      imageStatus: "complete",
      imageUrl: "data:image/webp;base64,AAAA",
    });
    expect(injected.result.isError).toBe(true);

    const users = await import("@/lib/auth/users");
    const other = await users.createUser({ username: "papa", password: "secret1" });
    principal = {
      role: "user",
      user: { id: other.id, username: other.username, displayName: null, dailyLimit: null },
    };
    expect((await call("get", { draftId })).result.isError).toBe(true);
  });
});
