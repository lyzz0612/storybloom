import { describe, expect, it } from "vitest";
import {
  BOOK_TITLE_MAX_LENGTH,
  bookAssetName,
  bookToDraftSeed,
  buildBookCharactersJson,
  buildBookPages,
  buildBookStoryText,
  countBookInnerPages,
  isSequentialBookPages,
  normalizeBookTitle,
  type PublishedBook,
} from "@/lib/books/book-model";
import { buildPublishBookInput } from "@/lib/books/client-books";
import { createDraftRecord, currentRevision, type DraftPage } from "@/lib/story-drafts";

function pages(count: number): DraftPage[] {
  return [
    { id: "cover", kind: "cover", page: 0, text: "封面", description: "", imageStatus: "empty" },
    ...Array.from({ length: count }, (_, index) => ({
      id: `page-${index + 1}`,
      kind: "inner" as const,
      page: index + 1,
      text: `第 ${index + 1} 页`,
      description: "",
      imageStatus: "empty" as const,
    })),
    {
      id: "back",
      kind: "back" as const,
      page: count + 1,
      text: "尾页",
      description: "",
      imageStatus: "empty" as const,
    },
  ];
}

function book(overrides: Partial<PublishedBook> = {}): PublishedBook {
  return {
    id: "book_1",
    title: "小满的鞋带",
    style: "watercolor",
    pageCount: 2,
    pages: [
      { kind: "cover", page: 0, text: "小满的鞋带", imageUrl: "/api/media/books/u/b/cover.webp" },
      { kind: "inner", page: 1, text: "第一页", imageUrl: "/api/media/books/u/b/page-01.webp" },
      { kind: "inner", page: 2, text: "第二页" },
      { kind: "back", page: 3, text: "晚安" },
    ],
    characters: [
      { name: "小满", role: "child", appearance: "扎着两个小辫" },
      { name: "妈妈", role: "parent", familyCharacterId: "0f8fad5b-d9cb-469f-a165-70867728950e" },
    ],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T00:00:00.000Z",
    ...overrides,
  };
}

describe("bookAssetName", () => {
  it("matches the export layout inside books/<id>/", () => {
    expect(bookAssetName({ kind: "cover", page: 0 })).toBe("cover.webp");
    expect(bookAssetName({ kind: "inner", page: 1 })).toBe("page-01.webp");
    expect(bookAssetName({ kind: "inner", page: 12 })).toBe("page-12.webp");
    expect(bookAssetName({ kind: "back", page: 13 })).toBe("back.webp");
  });
});

describe("buildBookPages", () => {
  it("copies the current draft pages without mutating them", () => {
    const source = pages(2);
    const snapshot = buildBookPages(source);

    expect(snapshot.map((page) => [page.kind, page.page, page.text])).toEqual([
      ["cover", 0, "封面"],
      ["inner", 1, "第 1 页"],
      ["inner", 2, "第 2 页"],
      ["back", 3, "尾页"],
    ]);
    expect(source[1].text).toBe("第 1 页");
    expect(countBookInnerPages(snapshot)).toBe(2);
  });

  it("keeps page images so publishing freezes the illustrations too", () => {
    const [snapshot] = buildBookPages([
      { kind: "cover", page: 0, text: "封面", imageUrl: "data:image/png;base64,AAA" },
    ]);
    expect(snapshot.imageUrl).toBe("data:image/png;base64,AAA");
  });

  it("sorts out-of-order input by page number", () => {
    const snapshot = buildBookPages([
      { kind: "inner", page: 2, text: "二" },
      { kind: "cover", page: 0, text: "封面" },
      { kind: "inner", page: 1, text: "一" },
    ]);
    expect(snapshot.map((page) => page.page)).toEqual([0, 1, 2]);
  });
});

describe("isSequentialBookPages", () => {
  it("accepts a cover, contiguous inner pages and a back page", () => {
    expect(isSequentialBookPages(pages(4))).toBe(true);
  });

  it("rejects a missing cover, gap, or duplicated back page", () => {
    const missingCover = pages(4).filter((page) => page.kind !== "cover");
    const gap = pages(4).map((page) =>
      page.page === 2 ? { ...page, page: 5 } : page,
    );
    const noBack = pages(4).filter((page) => page.kind !== "back");

    expect(isSequentialBookPages(missingCover)).toBe(false);
    expect(isSequentialBookPages(gap)).toBe(false);
    expect(isSequentialBookPages(noBack)).toBe(false);
  });
});

describe("buildBookStoryText", () => {
  it("writes the title, inner pages and back page in reading order", () => {
    const text = buildBookStoryText({
      title: "小满的鞋带",
      pages: [
        { kind: "back", page: 3, text: "晚安" },
        { kind: "inner", page: 1, text: "第一页" },
        { kind: "cover", page: 0, text: "封面文字" },
        { kind: "inner", page: 2, text: "第二页" },
      ],
    });

    expect(text).toBe("小满的鞋带\n\n封面文字\n\n第一页\n\n第二页\n\n晚安\n");
  });

  it("omits empty pages without leaving double blank blocks", () => {
    expect(
      buildBookStoryText({
        title: "标题",
        pages: [
          { kind: "inner", page: 1, text: "正文" },
          { kind: "inner", page: 2, text: "   " },
          { kind: "back", page: 3, text: "" },
        ],
      }),
    ).toBe("标题\n\n正文\n");
  });
});

describe("buildBookCharactersJson", () => {
  it("freezes only the durable character fields", () => {
    const parsed = JSON.parse(buildBookCharactersJson(book().characters));

    expect(parsed).toEqual([
      { name: "小满", role: "child", appearance: "扎着两个小辫" },
      {
        name: "妈妈",
        role: "parent",
        familyCharacterId: "0f8fad5b-d9cb-469f-a165-70867728950e",
      },
    ]);
  });

  it("writes an empty list as valid JSON", () => {
    expect(JSON.parse(buildBookCharactersJson([]))).toEqual([]);
  });
});

describe("bookToDraftSeed", () => {
  it("copies text, cast, style and images for a new draft", () => {
    const seed = bookToDraftSeed(book());

    expect(seed).toMatchObject({
      title: "小满的鞋带",
      coverText: "小满的鞋带",
      backText: "晚安",
      innerTexts: ["第一页", "第二页"],
      style: "watercolor",
      imagesByPage: {
        0: "/api/media/books/u/b/cover.webp",
        1: "/api/media/books/u/b/page-01.webp",
      },
    });
    expect(seed.characters).toHaveLength(2);
  });
});

describe("buildPublishBookInput", () => {
  it("sends the current draft revision as pages plus the cast", () => {
    const draft = createDraftRecord({
      title: "小满的鞋带",
      innerTexts: ["第一页", "第二页"],
      coverText: "小满的鞋带",
      style: "cartoon",
    });
    const revision = currentRevision(draft);
    const input = buildPublishBookInput({
      draft: {
        ...draft,
        characters: [
          {
            id: "char_1",
            name: "小满",
            role: "child",
            appearance: "小辫子",
            familyCharacterId: "0f8fad5b-d9cb-469f-a165-70867728950e",
            source: "library",
          },
        ],
      },
      pages: revision.pages,
    });

    expect(input.title).toBe("小满的鞋带");
    expect(input.style).toBe("cartoon");
    expect(input.pages.map((page) => page.kind)).toEqual([
      "cover",
      "inner",
      "inner",
      "back",
    ]);
    expect(input.pages[1].text).toBe("第一页");
    expect(input.characters).toEqual([
      {
        name: "小满",
        role: "child",
        appearance: "小辫子",
        familyCharacterId: "0f8fad5b-d9cb-469f-a165-70867728950e",
      },
    ]);
    expect("bookId" in input).toBe(false);
  });

  it("carries the overwrite target id", () => {
    const draft = createDraftRecord({ innerTexts: ["一", "二", "三", "四"] });
    const input = buildPublishBookInput({
      draft,
      pages: currentRevision(draft).pages,
      targetBookId: "book_1",
    });
    expect(input.bookId).toBe("book_1");
  });
});

describe("normalizeBookTitle", () => {
  it("trims and caps a long title", () => {
    expect(normalizeBookTitle("  小满的鞋带  ")).toBe("小满的鞋带");
    const long = normalizeBookTitle("长".repeat(BOOK_TITLE_MAX_LENGTH + 10));
    expect(long).toBe(`${"长".repeat(BOOK_TITLE_MAX_LENGTH)}…`);
  });
});
