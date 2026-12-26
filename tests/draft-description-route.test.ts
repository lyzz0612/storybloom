import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/drafts/[id]/description/route";
import { getTextConnection } from "@/lib/admin/ai-settings";
import { SESSION_COOKIE, signIn } from "@/lib/auth/session";
import { createUser } from "@/lib/auth/users";
import { closeDatabase, getDatabase } from "@/lib/db/sqlite";
import { createDraft } from "@/lib/drafts/draft-store";

const callbacks = vi.hoisted(() => [] as (() => Promise<void>)[]);

vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: (callback: () => Promise<void>) => callbacks.push(callback),
}));
vi.mock("@/lib/admin/ai-settings", () => ({ applyAiConnections: vi.fn(), getTextConnection: vi.fn() }));

const url = "http://localhost/api/drafts/current/description";
const context = (id: string) => ({ params: Promise.resolve({ id }) });
let dir: string;
let userId: string;
let token: string;
let draftId: string;

const headers = () => ({ cookie: `${SESSION_COOKIE}=${token}` });
const submit = (body: unknown, id = draftId) =>
  POST(new Request(url, { headers: headers(), method: "POST", body: JSON.stringify(body) }), context(id));
const poll = (taskId: string, id = draftId) =>
  GET(new Request(`${url}?taskId=${taskId}`, { headers: headers() }), context(id)).then(response => response.json());

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "sb-description-"));
  vi.stubEnv("STORYBLOOM_DB_PATH", join(dir, "db.sqlite"));
  vi.mocked(getTextConnection).mockReturnValue({
    baseUrl: "https://example.invalid/v1", apiKey: "private-api-key", model: "author",
  });
  const credentials = { username: "writer", password: "TestStory123" };
  userId = (await createUser(credentials)).id;
  token = (await signIn(credentials.username, credentials.password))!.token;
  draftId = createDraft(userId, { innerTexts: ["小熊起床了。", "小熊走进森林。"] })!.id;
  callbacks.length = 0;
});

afterEach(() => {
  closeDatabase();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

const answer = (description: unknown) => vi.fn().mockImplementation(() =>
  Promise.resolve(Response.json({ choices: [{ message: { content: JSON.stringify(description) } }] })));

it("answers with a task id at once and hands the description back through polling", async () => {
  const fetchMock = answer({ description: "晨光里的小屋" });
  vi.stubGlobal("fetch", fetchMock);

  const created = await (await submit({ page: 1 })).json();
  expect(created).toMatchObject({ status: "pending", taskId: expect.any(String) });
  // The model call is not tied to the POST that started it.
  expect(fetchMock).not.toHaveBeenCalled();
  expect(await poll(created.taskId)).toEqual({ status: "pending" });

  await callbacks[0]();
  expect(await poll(created.taskId)).toEqual({ status: "complete", description: "晨光里的小屋" });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const prompt = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
  expect(prompt.messages.at(-1).content).toContain("小熊走进森林。");
  expect(prompt.messages.at(-1).content).toContain('"targetPage":1');
});

it("reports a provider failure through the task and gives the daily generation back", async () => {
  vi.stubEnv("FREE_GENERATION_DAILY_LIMIT", "1");
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ error: "private-message" }, { status: 500 })));

  const created = await (await submit({ page: 1 })).json();
  expect(getDatabase().prepare("SELECT count FROM generations WHERE user_id = ?").pluck().get(userId)).toBe(1);
  await callbacks[0]();
  const result = await poll(created.taskId);
  expect(result).toMatchObject({ status: "failed", error: expect.any(String) });
  expect(JSON.stringify(result)).not.toContain("private-message");
  expect(getDatabase().prepare("SELECT count FROM generations WHERE user_id = ?").pluck().get(userId)).toBe(0);
});

it("still charges one generation per request and stops at the daily limit", async () => {
  vi.stubEnv("FREE_GENERATION_DAILY_LIMIT", "1");
  vi.stubGlobal("fetch", answer({ description: "晨光里的小屋" }));
  expect(await (await submit({ page: 1 })).json()).toMatchObject({ status: "pending" });
  const rejected = await submit({ page: 1 });
  expect(rejected.status).toBe(429);
  expect(await rejected.json()).toMatchObject({ error: "今日生成额度（1 次）已用完，请明天再试。" });
});

it("rejects foreign drafts and unknown task ids", async () => {
  vi.stubGlobal("fetch", answer({ description: "晨光里的小屋" }));
  const foreign = createDraft("someone-else", { innerTexts: ["别人的故事"] })!;
  expect((await submit({ page: 1 }, foreign.id)).status).toBe(404);
  expect(await poll("missing", draftId)).toEqual({ error: "这条生成任务已失效，请重新生成。" });
  expect(callbacks).toHaveLength(0);
});
