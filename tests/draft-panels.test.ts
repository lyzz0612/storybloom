import { expect, it } from "vitest";
import { insertPage, regenerate, removePage, reorder } from "@/features/draft/panels/board";
import { buildDraftPages } from "@/lib/drafts/draft-model";
import { isSequentialBookPages } from "@/lib/books/book-model";

const initial = buildDraftPages({ innerTexts: ["晨光。花开。", "黄昏。", "月夜。"] });
initial[1] = { ...initial[1], imageUrl: "image", imageStatus: "complete" };

it("moves text and illustration together without moving covers", () => {
  const next = reorder(initial, 1, 3);
  expect(next[3]).toEqual({ ...initial[1], page: 3 });
  expect(next[1].text).toBe("黄昏。");
  expect(isSequentialBookPages(next)).toBe(true);
  expect(reorder(initial, 0, 2)).toBe(initial);
  expect(reorder(initial, 2, 4)).toBe(initial);
});

it("inserts empty pages before the back without an upper page limit", () => {
  const next = insertPage(initial);
  expect(next[4]).toMatchObject({ text: "", imageStatus: "empty", page: 4 });
  expect(next[5].id).toBe(initial[4].id);
  expect(removePage(next, 4)).toEqual(initial);
  const one = buildDraftPages({ innerTexts: ["abc"] });
  expect(removePage(one, 1)).toBe(one);
  const full = buildDraftPages({ innerTexts: Array(16).fill("x") });
  const grown = insertPage(full);
  expect(grown).toHaveLength(full.length + 1);
  expect(grown.at(-2)).toMatchObject({ kind: "inner", text: "", page: 17 });
  expect(isSequentialBookPages(grown)).toBe(true);
});

it("rebuilds inner scenes without replacing page ids, covers or illustration state", () => {
  const board = { pages: ["清晨", "傍晚", "深夜"], descriptions: ["太阳初升", "窗台的橙光", "树上的月亮"], coverDescription: "封面远景", backDescription: "封底特写" };
  const next = regenerate(initial, board);
  expect(next.map(p => p.id)).toEqual(initial.map(p => p.id));
  expect(next[1]).toMatchObject({ imageUrl: "image", imageStatus: "complete" });
  expect(next.slice(1, -1).map(p => p.text)).toEqual(board.pages);
  expect(next.map(p => p.description)).toEqual([board.coverDescription, ...board.descriptions, board.backDescription]);
  expect(next[0].text).toBe(initial[0].text);
  expect(next.at(-1)?.text).toBe(initial.at(-1)?.text);
  expect(() => regenerate(initial, { ...board, descriptions: [] })).toThrow("原草稿未修改");
  expect(initial[1].text).toBe("晨光。花开。");
});
