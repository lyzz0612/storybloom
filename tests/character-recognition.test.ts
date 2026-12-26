import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { JsonChatError } from "@/lib/ai/json-chat";
import { getTextConnection } from "@/lib/admin/ai-settings";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { closeDatabase } from "@/lib/db/sqlite";
import { GET, POST } from "@/app/api/character-recognition/route";

const callbacks = vi.hoisted(() => [] as (() => Promise<void>)[]);

vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: (callback: () => Promise<void>) => callbacks.push(callback),
}));
vi.mock("@/lib/admin/ai-settings", () => ({ getTextConnection: vi.fn(() => ({
  baseUrl: "https://test.invalid/v1", apiKey: "test", model: "author",
})) }));
vi.mock("@/lib/storage", () => ({ cacheCharacterReference: vi.fn(async () => "photo-token") }));
vi.mock("@/lib/auth/session", async (original) => ({
  ...(await original<typeof import("@/lib/auth/session")>()),
  getAuthenticatedUser: vi.fn(async () => ({
    id: "writer", username: "writer", displayName: null, dailyLimit: null,
  })),
}));

const url = "http://localhost/api/character-recognition";

function recognize(storyText = "小舟和小狗在草地上奔跑。", pageTexts?: string[]) {
  return POST(new Request(url, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ storyText, pageTexts }),
  }));
}

/** Runs the background callback and reads what the page would poll. */
async function settle(created: { taskId: string }) {
  await callbacks.at(-1)!();
  return GET(new Request(`${url}?taskId=${created.taskId}`)).then(polled => polled.json());
}

function answer(json: object) {
  const fetch = vi.fn().mockImplementation(() => Promise.resolve(
    Response.json({ choices: [{ message: { content: JSON.stringify(json) } }] }),
  ));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "sb-recognition-"));
  vi.stubEnv("STORYBLOOM_DB_PATH", join(dir, "db.sqlite"));
  callbacks.length = 0;
});

afterEach(() => {
  closeDatabase();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

describe("character recognition", () => {
  it("returns the task id at once and hands the cast back through polling", async () => {
    const cast = { characters: [{ name: "小狗", role: "pet", appearance: "", pages: [1, 2] }] };
    const fetch = answer(cast);
    const created = await (await recognize("小舟和小狗在草地上奔跑。", ["小舟在草地上。", "小狗在奔跑。"])).json();
    expect(created).toMatchObject({ status: "pending", taskId: expect.any(String) });
    expect(fetch).not.toHaveBeenCalled();

    expect(await settle(created)).toEqual({ status: "complete", characters: cast.characters });
    const body = JSON.parse(fetch.mock.calls[0][1].body);
    expect(body.response_format.json_schema.name).toBe("story_characters");
    expect(body.messages.at(-1).content).toContain("第 1 页：\n小舟在草地上。");
    expect(body.messages.at(-1).content).toContain("第 2 页：\n小狗在奔跑。");
  });

  it("accepts more than six recognized characters", async () => {
    const characters = Array.from({ length: 8 }, (_, index) => ({
      name: `角色${index}`,
      role: "other",
      appearance: "",
      pages: [index % 2 + 1],
    }));
    answer({ characters });

    expect(await settle(await (await recognize()).json())).toEqual({ status: "complete", characters });
  });

  it("allows repeated story recognition without an hourly request cap", async () => {
    answer({ characters: [] });
    for (let attempt = 0; attempt < 35; attempt += 1) {
      expect((await recognize()).status).toBe(200);
    }
  });

  it("never substitutes a heuristic cast on invalid output", async () => {
    answer({ characters: [{ name: "某某", role: "unknown", appearance: "", pages: [] }] });
    const body = await settle(await (await recognize()).json());
    expect(body.status).toBe("failed");
    expect(body.error).toEqual(expect.any(String));
    expect(body.characters).toBeUndefined();
  });

  it("splits a collective family word into separate characters", async () => {
    answer({
      characters: [
        { name: "爸爸妈妈", role: "parent", appearance: "", pages: [1] },
        { name: "轩轩", role: "child", appearance: "", pages: [1, 2] },
      ],
    });
    expect(await settle(await (await recognize()).json())).toEqual({
      status: "complete",
      characters: [
        { name: "爸爸", role: "parent", appearance: "", pages: [1] },
        { name: "妈妈", role: "parent", appearance: "", pages: [1] },
        { name: "轩轩", role: "child", appearance: "", pages: [1, 2] },
      ],
    });
  });

  it("tells the model to split collective names and keep appearance stable", async () => {
    const fetch = answer({ characters: [] });
    await settle(await (await recognize()).json());
    const body = JSON.parse(fetch.mock.calls[0][1].body);
    const system: string = body.messages
      .filter((message: { role: string }) => message.role === "system")
      .map((message: { content: string }) => message.content)
      .join("\n");
    expect(system).toContain("必须拆分");
    expect(system).toContain("趴在车窗边");
    expect(system).toContain("眼睛亮晶晶");
  });

  it("rejects anonymous, invalid and unconfigured calls before requesting a model", async () => {
    const fetch = answer({});
    vi.mocked(getAuthenticatedUser).mockResolvedValueOnce(null);
    expect((await recognize()).status).toBe(401);
    expect((await recognize("  ")).status).toBe(400);
    vi.mocked(getTextConnection).mockImplementationOnce(() => { throw new JsonChatError("未配置", 503); });
    expect((await recognize()).status).toBe(503);
    expect(fetch).not.toHaveBeenCalled();
    expect(callbacks).toHaveLength(0);
  });

  it("batches long paginated stories and merges recurring characters", async () => {
    const pageTexts = Array.from({ length: 20 }, (_, index) => `第${index + 1}页正文`);
    const answers = [
      { characters: [{ name: "轩轩", role: "child", appearance: "", pages: [1, 8] }] },
      { characters: [
        { name: "轩轩", role: "child", appearance: "短发", pages: [9] },
        { name: "爸爸", role: "parent", appearance: "", pages: [9, 16] },
      ] },
      { characters: [
        { name: "轩轩", role: "child", appearance: "短发", pages: [20] },
        { name: "爸爸", role: "parent", appearance: "戴眼镜", pages: [17] },
      ] },
    ];
    const fetch = vi.fn();
    for (const value of answers) {
      fetch.mockResolvedValueOnce(Response.json({ choices: [{ message: { content: JSON.stringify(value) } }] }));
    }
    vi.stubGlobal("fetch", fetch);

    expect(await settle(await (await recognize("完整正文", pageTexts)).json())).toEqual({ status: "complete", characters: [
      { name: "轩轩", role: "child", appearance: "短发", pages: [1, 8, 9, 20] },
      { name: "爸爸", role: "parent", appearance: "戴眼镜", pages: [9, 16, 17] },
    ] });
    expect(fetch).toHaveBeenCalledTimes(3);
    const contents = fetch.mock.calls.map(call => JSON.parse(call[1].body).messages.at(-1).content);
    expect(contents[0]).toContain("第 1 页：");
    expect(contents[0]).toContain("第 8 页：");
    expect(contents[0]).not.toContain("第 9 页：");
    expect(contents[1]).toContain("第 9 页：");
    expect(contents[1]).toContain("第 16 页：");
    expect(contents[2]).toContain("第 17 页：");
    expect(contents[2]).toContain("第 20 页：");
  });

  it("keeps the task readable after the process that ran it is gone", async () => {
    answer({ characters: [] });
    const { taskId } = await (await recognize()).json();
    await callbacks[0]();
    // A lost id, or one from another owner, must not leak anything.
    expect(await (await GET(new Request(`${url}?taskId=missing`))).json()).toEqual({
      error: "这条生成任务已失效，请重新生成。",
    });
    expect((await GET(new Request(`${url}?taskId=${taskId}`))).status).toBe(200);
  });

  it("allows repeated photo recognition and keeps the independent vision model", async () => {
    vi.stubEnv("CHARACTER_VISION_MODEL", "vision");
    const fetch = answer({ valid: true, subjectCount: 1, summaryZh: "短发", prompt: "short hair" });
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const form = new FormData();
      form.set("image", new File(["test"], "test.png", { type: "image/png" }));
      const response = await POST(new Request(url, { method: "POST", body: form }));
      expect(await response.json()).toEqual({ summary: "短发", prompt: "short hair", referenceToken: "photo-token" });
    }
    expect(fetch).toHaveBeenCalledTimes(6);
    const body = JSON.parse(fetch.mock.calls[0][1].body);
    expect(body.model).toBe("vision");
    expect(body.messages.at(-1).content[1].type).toBe("image_url");
  });
});
