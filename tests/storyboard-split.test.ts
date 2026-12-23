import { describe, expect, it } from "vitest";
import {
  DEFAULT_STORYBOARD_PAGE_COUNT,
  describeStoryboardPage,
  isStoryboardPageCount,
  splitStoryIntoPages,
} from "@/lib/storyboard-split";

const STORY = [
  "小熊嘟嘟住在一座安静的森林里。他最喜欢在早晨的阳光里散步。",
  "有一天，嘟嘟在河边捡到一颗会发光的种子。他把它种在自家门口。",
  "种子很快就长成了一棵树，树上挂满了小小的星星。",
  "夜里，森林里的小动物们都来看星星。大家安静地坐在一起。",
  "嘟嘟发现，最亮的那颗星星一直在对着他眨眼睛。",
  "他轻轻说了一声谢谢。星星晃了晃，落下一片金色的叶子。",
  "第二天早上，树下多了一条金色的小路，一直通向远方。",
  "嘟嘟明白了：把好东西分享出去，路就会变得又长又亮。",
].join("");

function joined(pages: string[]) {
  return pages.join("").replace(/\s+/g, "");
}

describe("storyboard split", () => {
  it("always returns the requested page count", () => {
    for (const pageCount of [4, 8, 12, 16]) {
      expect(splitStoryIntoPages(STORY, pageCount)).toHaveLength(pageCount);
    }
    expect(DEFAULT_STORYBOARD_PAGE_COUNT).toBe(8);
  });

  it("accepts any multiple of four without an upper limit", () => {
    for (const pageCount of [4, 8, 12, 16, 20, 40]) {
      expect(isStoryboardPageCount(pageCount)).toBe(true);
    }
    for (const pageCount of [0, 1, 3, 5, 10, 18, -4, 4.5]) {
      expect(isStoryboardPageCount(pageCount)).toBe(false);
    }
  });

  it("keeps every character of the story in order", () => {
    for (const pageCount of [4, 8, 12, 16, 20]) {
      expect(joined(splitStoryIntoPages(STORY, pageCount))).toBe(
        STORY.replace(/\s+/g, ""),
      );
    }
  });

  it("does not leave empty inner pages when there is enough text", () => {
    for (const pageCount of [4, 8]) {
      const pages = splitStoryIntoPages(STORY, pageCount);
      expect(pages.filter((page) => !page)).toHaveLength(0);
    }
  });

  it("splits a single long paragraph so short stories still fill every page", () => {
    const oneParagraph = "小兔出门了，他要去看看山那边的世界，一路上遇到了风、遇到了雨，也遇到了愿意陪他走一段路的朋友。";
    const pages = splitStoryIntoPages(oneParagraph, 4);
    expect(pages).toHaveLength(4);
    expect(joined(pages)).toBe(oneParagraph.replace(/\s+/g, ""));
  });

  it("returns blank pages for empty text instead of throwing", () => {
    expect(splitStoryIntoPages("   ", 8)).toEqual(Array.from({ length: 8 }, () => ""));
  });

  it("derives a short scene hint from the page text", () => {
    expect(describeStoryboardPage("小熊嘟嘟住在一座安静的森林里。他最喜欢散步。")).toBe(
      "小熊嘟嘟住在一座安静的森林里",
    );
    expect(describeStoryboardPage("")).toBe("");
  });
});
