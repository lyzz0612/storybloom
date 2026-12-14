import { afterEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { probeJsonCapabilities, requestJson } from "@/lib/ai/json-chat";

const connection = { model: "example", apiKey: "private-test-key", baseUrl: "https://example.test/v1/" };
const input = { connection, name: "test", messages: [], schema: { type: "object" },
  validate: (value: unknown) => z.object({ count: z.number() }).strict().parse(value) };
const answer = (content: string, finish_reason = "stop") => Response.json({ choices: [{ message: { content }, finish_reason }] });
const unsupported = () => Response.json({ error: { message: "response_format is not supported" } }, { status: 400 });
afterEach(() => vi.unstubAllGlobals());

it("rejects ignored schema parameters and tests JSON mode independently", async () => {
  const send = vi.fn().mockResolvedValueOnce(answer('{"ok":true}')).mockResolvedValueOnce(answer('{"ok":true}'));
  vi.stubGlobal("fetch", send);
  expect(await probeJsonCapabilities(connection)).toMatchObject({ structured: false, jsonMode: true });
  expect(send.mock.calls.map(([, req]) => JSON.parse(req.body).response_format.type)).toEqual(["json_schema", "json_object"]);
});

it("uses plain prompts and syntax repair when neither parameter works", async () => {
  const send = vi.fn().mockResolvedValueOnce(unsupported()).mockResolvedValueOnce(unsupported())
    .mockResolvedValueOnce(answer("{ok:true,}")).mockResolvedValueOnce(answer("```json\n{count:4,}\n```"));
  vi.stubGlobal("fetch", send);
  const capabilities = await probeJsonCapabilities(connection);
  expect(capabilities).toMatchObject({ structured: false, jsonMode: false });
  expect(await requestJson({ ...input, connection: { ...connection, capabilities } })).toEqual({ count: 4 });
  expect(JSON.parse(send.mock.calls[3][1].body)).not.toHaveProperty("response_format");
});

it("downgrades only format errors and validates repaired business fields", async () => {
  const send = vi.fn().mockResolvedValueOnce(unsupported()).mockResolvedValueOnce(answer("{count:'not a number'}"));
  vi.stubGlobal("fetch", send);
  await expect(requestJson(input)).rejects.toThrow("不符合");
  expect(send).toHaveBeenCalledTimes(2);
});

it.each([401, 403, 429, 500])("does not retry or expose upstream content on HTTP %i", async status => {
  const send = vi.fn().mockResolvedValue(Response.json({ error: connection.apiKey }, { status }));
  vi.stubGlobal("fetch", send);
  await expect(requestJson(input)).rejects.toMatchObject({ name: "JsonChatError", message: expect.not.stringContaining(connection.apiKey) });
  expect(send).toHaveBeenCalledTimes(1);
});

it("rejects an explicitly truncated response without trying to repair it", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(answer('{"count":4', "length")));
  await expect(requestJson(input)).rejects.toThrow("输出达到上限");
});
