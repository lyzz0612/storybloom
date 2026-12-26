import { afterEach, describe, expect, it, vi } from "vitest";
import { JsonChatError } from "@/lib/ai/json-chat";
import { getTextConnection } from "@/lib/admin/ai-settings";
import { rejectAnonymous } from "@/lib/auth/require-user-response";
import { POST } from "@/app/api/character-recognition/route";

vi.mock("@/lib/admin/ai-settings", () => ({ getTextConnection: vi.fn(() => ({
  baseUrl: "https://test.invalid/v1", apiKey: "test", model: "author",
})) }));
vi.mock("@/lib/storage", () => ({ cacheCharacterReference: vi.fn(async () => "photo-token") }));
vi.mock("@/lib/auth/require-user-response", () => ({ rejectAnonymous: vi.fn(async () => null) }));

function recognize(storyText = "小舟和小狗在草地上奔跑。", pageTexts?: string[]) {
  return POST(new Request("http://localhost/api/character-recognition", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ storyText, pageTexts }),
  }));
}

function answer(json: object) {
  const fetch = vi.fn().mockImplementation(() => Promise.resolve(
    Response.json({ choices: [{ message: { content: JSON.stringify(json) } }] }),
  ));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("character recognition", () => {
  it("returns validated draft characters from a model response", async () => {
    const cast = { characters: [{ name: "小狗", role: "pet", appearance: "", pages: [1, 2] }] };
    const fetch = answer(cast);
    expect(await (await recognize("小舟和小狗在草地上奔跑。", ["小舟在草地上。", "小狗在奔跑。"])).json()).toEqual(cast);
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

    expect(await (await recognize()).json()).toEqual({ characters });
  });

  it("allows repeated story recognition without an hourly request cap", async () => {
    answer({ characters: [] });
    for (let attempt = 0; attempt < 35; attempt += 1) {
      expect((await recognize()).status).toBe(200);
    }
  });

  it("never substitutes a heuristic cast on invalid output", async () => {
    answer({ characters: [{ name: "某某", role: "unknown", appearance: "", pages: [] }] });
    expect((await recognize()).status).toBe(502);
  });

  it("splits a collective family word into separate characters", async () => {
    answer({
      characters: [
        { name: "爸爸妈妈", role: "parent", appearance: "", pages: [1] },
        { name: "轩轩", role: "child", appearance: "", pages: [1, 2] },
      ],
    });
    expect(await (await recognize()).json()).toEqual({
      characters: [
        { name: "爸爸", role: "parent", appearance: "", pages: [1] },
        { name: "妈妈", role: "parent", appearance: "", pages: [1] },
        { name: "轩轩", role: "child", appearance: "", pages: [1, 2] },
      ],
    });
  });

  it("tells the model to split collective names and keep appearance stable", async () => {
    const fetch = answer({ characters: [] });
    await recognize();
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
    vi.mocked(rejectAnonymous).mockResolvedValueOnce(Response.json({}, { status: 401 }));
    expect((await recognize()).status).toBe(401);
    expect((await recognize("  ")).status).toBe(400);
    vi.mocked(getTextConnection).mockImplementationOnce(() => { throw new JsonChatError("未配置", 503); });
    expect((await recognize()).status).toBe(503);
    expect(fetch).not.toHaveBeenCalled();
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

    expect(await (await recognize("完整正文", pageTexts)).json()).toEqual({ characters: [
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

  it("allows repeated photo recognition and keeps the independent vision model", async () => {
    vi.stubEnv("CHARACTER_VISION_MODEL", "vision");
    const fetch = answer({ valid: true, subjectCount: 1, summaryZh: "短发", prompt: "short hair" });
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const form = new FormData();
      form.set("image", new File(["test"], "test.png", { type: "image/png" }));
      const response = await POST(new Request("http://localhost/api/character-recognition", { method: "POST", body: form }));
      expect(await response.json()).toEqual({ summary: "短发", prompt: "short hair", referenceToken: "photo-token" });
    }
    expect(fetch).toHaveBeenCalledTimes(6);
    const body = JSON.parse(fetch.mock.calls[0][1].body);
    expect(body.model).toBe("vision");
    expect(body.messages.at(-1).content[1].type).toBe("image_url");
  });
});
