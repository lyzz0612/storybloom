import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { closeDatabase } from "@/lib/db/sqlite";
import { getAiTask } from "@/lib/ai-tasks/ai-task-store";
import { createDraft, getDraft, updateDraft } from "@/lib/drafts/draft-store";
import { currentRevision } from "@/lib/drafts/draft-model";

const mocks = vi.hoisted(() => ({
  afterCallbacks: [] as Array<() => unknown>,
  generateIllustration: vi.fn(),
}));

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (callback: () => unknown) => mocks.afterCallbacks.push(callback),
}));

vi.mock("@/lib/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/session")>()),
  getAuthenticatedUser: async () => ({
    id: "alice", username: "alice", displayName: null, dailyLimit: null,
  }),
}));

vi.mock("@/lib/request-rate-limit", () => ({
  allowIpRequest: async () => true,
  getClientIp: () => "127.0.0.1",
}));

vi.mock("@/lib/auth/quota", () => ({
  QUOTA_EXHAUSTED_MESSAGE: (limit: number) =>
    `今日生成额度（${limit} 次）已用完，请明天再试。`,
  quotaScopes: {
    draftIllustrations: (draftId: string) => `illustration:draft:${draftId}`,
  },
  reserveGeneration: () => ({
    success: true,
    charged: true,
    limit: 3,
    remaining: 2,
    release: async () => undefined,
  }),
}));

vi.mock("@/lib/image-generator", () => ({
  generateIllustration: mocks.generateIllustration,
}));

import { GET, POST } from "@/app/api/draft-illustration/route";

let root: string;
let generated: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "storybloom-draft-illustration-"));
  vi.stubEnv("STORYBLOOM_DATA_DIR", root);
  vi.stubEnv("STORYBLOOM_DB_PATH", path.join(root, "test.sqlite"));
  vi.stubEnv("STORYBLOOM_MEDIA_DIR", path.join(root, "media"));
  mocks.afterCallbacks.length = 0;
  const webp = await sharp({
    create: { width: 640, height: 640, channels: 3, background: { r: 190, g: 140, b: 110 } },
  }).webp().toBuffer();
  generated = `data:image/webp;base64,${webp.toString("base64")}`;
  mocks.generateIllustration.mockResolvedValue({ imageUrl: generated, quality: {}, attempts: [] });
});

afterEach(async () => {
  closeDatabase();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

/** The body the workspace posts: it already carries the description being saved. */
function illustrationRequest(draftId: string, position: number, description: string) {
  const draft = getDraft("alice", draftId)!;
  const page = currentRevision(draft).pages[position];
  return new NextRequest("http://localhost/api/draft-illustration", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      draftId, pageKind: page.kind, page: page.page,
      innerPageCount: currentRevision(draft).pageCount, title: draft.title,
      text: page.text, description, style: draft.style, characters: draft.characters,
    }),
  });
}

async function accept(request: NextRequest) {
  const response = await POST(request);
  const body = await response.json();
  expect(response.status).toBe(202);
  return body.taskId as string;
}

async function settle() {
  for (const run of mocks.afterCallbacks) await run();
}

async function poll(taskId: string) {
  const response = await GET(new NextRequest(
    `http://localhost/api/draft-illustration?taskId=${taskId}`,
  ));
  return { status: response.status, body: await response.json() };
}

function pageAt(draftId: string, position: number) {
  return currentRevision(getDraft("alice", draftId)!).pages[position];
}

describe("draft illustration request lifecycle", () => {
  it("finishes the picture when the description autosave lands after the request", async () => {
    const draft = createDraft("alice", { title: "月亮", innerTexts: ["月亮", "星星"] })!;
    const page = pageAt(draft.id, 1);
    const description = "五岁女孩站在窗边看月亮，暖色灯光";

    // The workspace asks for the picture first, then the queued description
    // autosave for the same content reaches the server.
    const taskId = await accept(illustrationRequest(draft.id, 1, description));
    updateDraft("alice", draft.id, {
      pageTexts: [{ id: page.id, text: page.text, description }],
    });

    expect(getAiTask("alice", taskId)!.status).not.toBe("cancelled");
    await settle();
    const result = await poll(taskId);

    expect(getAiTask("alice", taskId)!.status).toBe("complete");
    expect(result.body.status).toBe("complete");
    expect(pageAt(draft.id, 1)).toMatchObject({
      imageStatus: "complete",
      imageUrl: expect.stringContaining("/api/media/drafts/"),
    });
  });

  it("only retires the page whose description changed", async () => {
    const draft = createDraft("alice", { title: "月亮", innerTexts: ["月亮", "星星"] })!;
    const second = pageAt(draft.id, 2);
    const firstTask = await accept(illustrationRequest(draft.id, 1, ""));
    const secondTask = await accept(illustrationRequest(draft.id, 2, "星星挂在树梢"));

    updateDraft("alice", draft.id, {
      pageTexts: [{ id: second.id, text: second.text, description: "星星落进湖里" }],
    });

    expect(getAiTask("alice", firstTask)!.status).toBe("queued");
    expect(getAiTask("alice", secondTask)!.status).toBe("cancelled");
    expect(pageAt(draft.id, 2)).toMatchObject({
      imageStatus: "failed",
      imageError: "这一页的内容已修改，本次生成已取消。",
    });

    await settle();

    expect((await poll(firstTask)).body.status).toBe("complete");
    expect(pageAt(draft.id, 1).imageStatus).toBe("complete");
    expect((await poll(secondTask)).body).toMatchObject({
      status: "failed",
      error: "这一页的内容已修改，本次生成已取消。",
    });
    expect(pageAt(draft.id, 2).imageUrl).toBeUndefined();
  });
});
