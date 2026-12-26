import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/story-texts/[id]/board/route";
import { GET as rebuildStatus, POST as rebuild } from "@/app/api/drafts/[id]/board/route";
import { POST as confirm } from "@/app/api/drafts/route";
import { createUser } from "@/lib/auth/users";
import { SESSION_COOKIE, signIn } from "@/lib/auth/session";
import { closeDatabase, getDatabase } from "@/lib/db/sqlite";
import { createDraft, getDraft, listDraftSummaries } from "@/lib/drafts/draft-store";
import { createStoryText, saveStoryText } from "@/lib/stories/story-text-store";
import { getTextConnection } from "@/lib/admin/ai-settings";
import { JsonChatError } from "@/lib/ai/json-chat";

const callbacks = vi.hoisted(() => [] as (() => Promise<void>)[]);
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: (callback: () => Promise<void>) => callbacks.push(callback),
}));
vi.mock("@/lib/admin/ai-settings", () => ({ applyAiConnections: vi.fn(), getTextConnection: vi.fn() }));

const board = {
  pages: ["春天来了。", "花开了。", "蝴蝶飞来了。", "小熊醒来了。"],
  descriptions: ["初春的溪流远景", "花蕾近景", "蝴蝶飞过花丛", "小熊揉眼睛"],
  coverDescription: "小熊和蝴蝶", backDescription: "黄昏中的花园",
};
const rawPages = ["封面", ...board.pages, "封底"].map((text, i) => ({
  kind: i === 0 ? "cover" : i === 5 ? "back" : "inner", text, description: "旧画面", imageUrl: "private-photo",
}));
const modelResponse = (output: unknown) => Response.json({ choices: [{ message: { content: JSON.stringify(output) } }] });
const fetchMock = vi.fn<typeof fetch>();
const context = (id: string) => ({ params: Promise.resolve({ id }) });
let dir: string, userId: string, token: string, storyId: string;
const url = "http://localhost/api/board";
const headers = () => ({ cookie: `${SESSION_COOKIE}=${token}` });
const request = (body: unknown) => new Request(url, { headers: headers(), method: "POST", body: JSON.stringify(body) });
const poll = (taskId: string) => GET(new Request(`${url}?task=${taskId}`, { headers: headers() }), context(storyId)).then(r => r.json());
const pollDraft = (taskId: string, draftId: string) =>
  rebuildStatus(new Request(`${url}?taskId=${taskId}`, { headers: headers() }), context(draftId)).then(r => r.json());
/** Submits a draft rebuild, runs its background callback and reads the poll. */
async function rebuildBoard(draftId: string, body: unknown) {
  const { taskId } = await (await rebuild(request(body), context(draftId))).json();
  await callbacks.at(-1)!();
  return pollDraft(taskId, draftId);
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "sb-board-"));
  vi.stubEnv("STORYBLOOM_DB_PATH", join(dir, "db.sqlite"));
  vi.stubGlobal("fetch", fetchMock.mockReset());
  vi.mocked(getTextConnection).mockReturnValue({ baseUrl: "https://example.invalid/v1", apiKey: "private-api-key", model: "director" });
  const credentials = { username: "writer", password: "TestStory123" };
  userId = (await createUser(credentials)).id;
  token = (await signIn(credentials.username, credentials.password))!.token;
  storyId = createStoryText(userId, { text: board.pages.join("") }).id;
  callbacks.length = 0;
});

afterEach(() => {
  closeDatabase();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

it("invokes the configured model once, resumes its validated result and waits for confirmation", async () => {
  fetchMock.mockResolvedValueOnce(modelResponse(board));
  const { taskId } = await (await POST(request({ pageCount: 4, instruction: "用远景开场" }), context(storyId))).json();
  expect(await poll(taskId)).toEqual({ status: "pending" });
  await callbacks[0]();
  closeDatabase();
  expect(await poll(taskId)).toEqual({ status: "complete", ...board });
  expect(await poll(taskId)).toEqual({ status: "complete", ...board });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const payload = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
  expect(payload.model).toBe("director");
  expect(payload.messages.at(-1).content).toContain("用远景开场");
  expect(payload.messages.at(-1).content).toContain(board.pages.join(""));
  const saved = getDatabase().prepare("SELECT value FROM kv WHERE key LIKE 'board:%'").pluck().get();
  expect(saved).not.toContain("private-api-key");
  expect(saved).not.toContain("用远景开场");
  expect(listDraftSummaries(userId)).toEqual([]);
  const create = () => confirm(request({ innerTexts: board.pages, storyId })).then(r => r.json());
  expect((await create()).draft.id).toEqual((await create()).draft.id);
  expect(listDraftSummaries(userId)).toMatchObject([{ pageCount: 4, published: false, completePages: 0 }]);
  saveStoryText(userId, storyId, { text: "冬天来了。" });
  expect((await poll(taskId)).status).toBe("failed");
});

it("blocks anonymous, foreign and malformed requests before calling the model", async () => {
  const foreign = createStoryText("other", { text: "另一个故事" });
  const draft = createDraft("other", { innerTexts: board.pages })!;
  expect((await POST(new Request(url), context(storyId))).status).toBe(401);
  expect((await rebuild(new Request(url), context(draft.id))).status).toBe(401);
  expect((await POST(request({ pageCount: 4 }), context(foreign.id))).status).toBe(404);
  expect((await rebuild(request({ pages: rawPages }), context(draft.id))).status).toBe(404);
  expect((await POST(request({ pageCount: 0 }), context(storyId))).status).toBe(400);
  expect(callbacks).toHaveLength(0);
  expect(fetchMock).not.toHaveBeenCalled();
});

it("does not substitute a local split on missing configuration", async () => {
  const draft = createDraft(userId, { innerTexts: board.pages })!;
  vi.mocked(getTextConnection).mockImplementation(() => { throw new JsonChatError("未配置文本模型", 503); });
  expect((await POST(request({ pageCount: 4 }), context(storyId))).status).toBe(503);
  expect((await rebuild(request({ pages: rawPages }), context(draft.id))).status).toBe(503);
  expect(callbacks).toHaveLength(0);
  expect(fetchMock).not.toHaveBeenCalled();
});

it("rejects missing pages, blank descriptions and provider failures without saving invalid content", async () => {
  const draft = createDraft(userId, { innerTexts: board.pages })!;
  fetchMock.mockResolvedValueOnce(modelResponse({ ...board, pages: ["invalid-private-value"] }))
    .mockResolvedValueOnce(modelResponse({ ...board, descriptions: ["1", "2", "3", " "] }))
    .mockResolvedValueOnce(Response.json({ error: "private-message" }, { status: 500 }));
  const { taskId } = await (await POST(request({ pageCount: 4 }), context(storyId))).json();
  await callbacks[0]();
  expect(await poll(taskId)).toMatchObject({ status: "failed", error: expect.any(String) });
  expect(getDatabase().prepare("SELECT value FROM kv WHERE key LIKE 'board:%'").pluck().get()).not.toContain("invalid-private-value");
  for (let i = 0; i < 2; i++) {
    const result = JSON.stringify(await rebuildBoard(draft.id, { pages: rawPages }));
    expect(JSON.parse(result)).toMatchObject({ status: "failed", error: expect.any(String) });
    expect(result).not.toContain("private-message");
  }
  expect(getDraft(userId, draft.id)).toEqual(draft);
});

it("rebuilds from the submitted draft pages without sending images or mutating persisted data", async () => {
  const draft = createDraft(userId, { innerTexts: ["旧文字"] })!;
  fetchMock.mockResolvedValueOnce(modelResponse(board));
  expect(await rebuildBoard(draft.id, { pages: rawPages, instruction: "调亮色调" }))
    .toEqual({ status: "complete", ...board });
  const prompt = JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).messages.at(-1).content;
  expect(prompt).toContain("调亮色调");
  expect(prompt).toContain("旧画面");
  expect(prompt).not.toContain("private-photo");
  expect(getDraft(userId, draft.id)).toEqual(draft);
});
