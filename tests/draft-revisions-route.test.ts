import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { closeDatabase } from "@/lib/db/sqlite";
import { createDraft } from "@/lib/drafts/draft-store";
import { GET as getDraft, PATCH as patchDraft } from "@/app/api/drafts/[id]/route";
import { POST as postRevision } from "@/app/api/drafts/[id]/revisions/route";
import { GET as getRevision } from "@/app/api/drafts/[id]/revisions/[revision]/route";

vi.mock("@/lib/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/session")>()),
  requireAuthenticatedUser: async () => ({ id: "alice", username: "alice", displayName: null, dailyLimit: null }),
}));
vi.mock("@/lib/request-rate-limit", () => ({
  allowIpRequest: async () => true,
  getClientIp: () => "127.0.0.1",
}));

let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "storybloom-revision-route-"));
  vi.stubEnv("STORYBLOOM_DATA_DIR", root);
  vi.stubEnv("STORYBLOOM_DB_PATH", path.join(root, "test.sqlite"));
  vi.stubEnv("STORYBLOOM_MEDIA_DIR", path.join(root, "media"));
});

afterEach(async () => {
  closeDatabase();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

function request(url: string, init?: RequestInit) {
  return new NextRequest(`http://localhost${url}`, init);
}

describe("draft revision routes", () => {
  it("answers a content save with success only and keeps page bodies out of the read", async () => {
    const draft = createDraft("alice", { innerTexts: ["一"] })!;
    const params = { params: Promise.resolve({ id: draft.id }) };

    const patched = await patchDraft(request(`/api/drafts/${draft.id}`, {
      method: "PATCH",
      body: JSON.stringify({ title: "新标题" }),
    }), params);
    expect(await patched.json()).toEqual({ ok: true });

    const loaded = await (await getDraft(request(`/api/drafts/${draft.id}`), params)).json();
    expect(loaded.draft.pages).toHaveLength(3);
    expect(loaded.draft.revisions[0]).not.toHaveProperty("pages");
    expect(loaded.draft.revisions[0]).toMatchObject({ revision: 1, pinned: false, hasMeta: true });
  });

  it("reuses an unchanged version, names and pins a new one, reads it alone, then restores it", async () => {
    const draft = createDraft("alice", { innerTexts: ["一"] })!;
    const params = { params: Promise.resolve({ id: draft.id }) };
    const post = (body: unknown) => postRevision(request(`/api/drafts/${draft.id}/revisions`, {
      method: "POST",
      body: JSON.stringify(body),
    }), params);

    // 内容与最新版本一致时复用，不堆重复版本。
    expect((await (await post({ action: "snapshot" })).json()).created).toBe(false);

    const edited = draft.pages.map(page => page.kind === "inner" ? { ...page, text: "改后" } : page);
    await patchDraft(request(`/api/drafts/${draft.id}`, { method: "PATCH", body: JSON.stringify({ pages: edited }) }), params);

    const created = await (await post({ action: "snapshot", label: "定稿", pin: true })).json();
    expect(created).toMatchObject({ revision: 2, created: true });
    expect(created.draft.revisions.find((item: { revision: number }) => item.revision === 2))
      .toMatchObject({ label: "定稿", pinned: true });

    const detail = await (await getRevision(
      request(`/api/drafts/${draft.id}/revisions/1`),
      { params: Promise.resolve({ id: draft.id, revision: "1" }) },
    )).json();
    expect(detail.revision.pages[1].text).toBe("一");
    // 版本快照不持有插画字段，避免存储随版本数量放大。
    expect(detail.revision.pages[1]).not.toHaveProperty("imageUrl");

    const restored = await (await post({ action: "restore", revision: 1 })).json();
    expect(restored.draft.pages[1].text).toBe("一");
    expect(restored.draft.revisions.map((item: { revision: number }) => item.revision)).toEqual([1, 2, 3]);

    expect((await post({ action: "delete", revision: 3 })).status).toBe(400);
    const deleted = await (await post({ action: "delete", revision: 1 })).json();
    expect(deleted.draft.revisions.map((item: { revision: number }) => item.revision)).toEqual([2, 3]);
  });
});
