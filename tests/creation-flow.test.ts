import { afterEach, expect, it, vi } from "vitest";
import { queryTask, startBoard, startStory } from "@/features/create/editor/generation";
import type { Inspiration } from "@/lib/inspirations/inspiration-model";

afterEach(() => vi.unstubAllGlobals());

it("uses only text context during generation and recovers plain prose without source metadata", async () => {
  const idea: Inspiration = {
    id: "private-id", childKey: "private-child", childName: "小满", occurredOn: "2026-12-01",
    statement: "踩落叶", note: "公园", facts: "捡到一片树叶", allowedImaginations: "树叶会说话",
    readingStage: "4-5", createdAt: "", updatedAt: "", photos: [{ id: "a", name: "照片", url: "private-url" }],
  };
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ taskId: "story_task_123" }))
    .mockResolvedValueOnce(Response.json({ taskId: "story_task_123", status: "generating_text" }))
    .mockResolvedValueOnce(Response.json({ taskId: "story_task_123", status: "reviewing_outline", result: {
      coverTitle: "落叶", pages: [{ zhText: "秋天到了。" }, { zhText: "脚下沙沙响。" }], input: idea,
    } }));
  vi.stubGlobal("fetch", fetcher);
  const { taskId } = await startStory(idea);
  const payload = fetcher.mock.calls[0][1].body;
  expect(payload).not.toContain("private-");
  expect(JSON.parse(payload)).toMatchObject({ customTheme: idea.statement, parentFacts: idea.facts, allowedImaginations: idea.allowedImaginations });
  const task = { taskId, storyId: "new", kind: "story" } as const;
  expect(await queryTask(task)).toBeNull();
  expect(await queryTask(task)).toEqual({ kind: "story", title: "落叶", text: "秋天到了。\n\n脚下沙沙响。" });
});

it("loads an unconfirmed board by owner story and task id without creating a draft", async () => {
  const board = { pages: ["甲", "乙", "丙", "丁"], descriptions: ["远景", "中景", "近景", "特写"], coverDescription: "开场", backDescription: "尾声" };
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ taskId: "board_123456" }))
    .mockResolvedValueOnce(Response.json({ status: "complete", ...board }));
  vi.stubGlobal("fetch", fetcher);
  const { taskId } = await startBoard("story1", 4, " 逐步推进 ");
  expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({ pageCount: 4, instruction: "逐步推进" });
  expect(await queryTask({ storyId: "story1", taskId, kind: "board" })).toEqual({ kind: "board", ...board });
  expect(fetcher.mock.calls.map(call => call[0])).toEqual(["/api/story-texts/story1/board", "/api/story-texts/story1/board?task=board_123456"]);
});

it("rejects a plain text split instead of treating it as AI scene direction", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ status: "complete", pages: ["一", "二"] })));
  await expect(queryTask({ storyId: "s", taskId: "board_123456", kind: "board" })).rejects.toThrow("画面描述不完整");
});
