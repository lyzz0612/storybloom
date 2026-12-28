import { describe, expect, it } from "vitest";
import {
  DRAFT_REVISION_LIMIT,
  appendDraftRevision,
  applyDraftPages,
  buildDraftPages,
  countInnerPages,
  createDraftRecord,
  currentRevision,
  renameDraftRecord,
  restoreDraftRevision,
  withAddedCharacters,
  withRemovedCharacter,
} from "@/lib/story-drafts";

describe("buildDraftPages", () => {
  it("orders cover, inner pages, then the back page", () => {
    const pages = buildDraftPages({ innerTexts: ["一", "二", "三"], coverText: "封面" });

    expect(pages.map((page) => page.kind)).toEqual([
      "cover",
      "inner",
      "inner",
      "inner",
      "back",
    ]);
    expect(pages.map((page) => page.page)).toEqual([0, 1, 2, 3, 4]);
    expect(pages[0].text).toBe("封面");
    expect(pages[4].text).toBe("");
    expect(countInnerPages(pages)).toBe(3);
  });

  it("does not substitute story sentences for missing descriptions", () => {
    const pages = buildDraftPages({ innerTexts: ["小满系好了鞋带。第二句。"] });

    expect(pages[1].description).toBe("");
    expect(pages[0].description).toBe("");
  });

  it("preserves the supplied scene direction for every page in the first revision", () => {
    const draft = createDraftRecord({ innerTexts: ["早晨。", "夜晚。"], descriptions: ["朝阳远景", "窗边特写"],
      coverDescription: "一间木屋", backDescription: "熄灯后的天空" });
    expect(currentRevision(draft).pages.map(p => p.description)).toEqual(["一间木屋", "朝阳远景", "窗边特写", "熄灯后的天空"]);
  });

  it("starts every page without an image", () => {
    const pages = buildDraftPages({ innerTexts: ["一"] });

    expect(pages.every((page) => page.imageStatus === "empty")).toBe(true);
    expect(new Set(pages.map((page) => page.id)).size).toBe(pages.length);
  });
});

describe("createDraftRecord", () => {
  it("creates revision 1 with the inner page count", () => {
    const draft = createDraftRecord({
      id: "draft_1",
      title: "第一双鞋带",
      innerTexts: ["一", "二"],
      now: "2026-01-01T00:00:00.000Z",
    });

    expect(draft.revisions).toHaveLength(1);
    expect(draft.revisions[0].revision).toBe(1);
    expect(draft.revisions[0].pageCount).toBe(2);
    expect(draft.revisions[0].pages).toHaveLength(4);
    expect(draft.title).toBe("第一双鞋带");
    expect(draft.characters).toEqual([]);
    expect(draft.style).toBe("watercolor");
    expect(draft.createdAt).toBe("2026-01-01T00:00:00.000Z");
  });

  it("falls back to a default title", () => {
    const draft = createDraftRecord({ innerTexts: ["一"] });

    expect(draft.title).toBe("未命名绘本");
  });
});

describe("applyDraftPages", () => {
  it("keeps the revision number and replaces the pages in place", () => {
    const draft = createDraftRecord({ id: "draft_1", innerTexts: ["一", "二"] });
    const edited = currentRevision(draft).pages.map((page) =>
      page.kind === "inner" ? { ...page, text: `${page.text}（改）` } : page,
    );

    const next = applyDraftPages(draft, edited, "2026-02-02T00:00:00.000Z");

    expect(next.revisions).toHaveLength(1);
    expect(currentRevision(next).revision).toBe(1);
    expect(currentRevision(next).pages[1].text).toBe("一（改）");
    expect(next.updatedAt).toBe("2026-02-02T00:00:00.000Z");
  });

  it("recounts inner pages when a page is removed", () => {
    const draft = createDraftRecord({ id: "draft_1", innerTexts: ["一", "二", "三"] });
    const withoutOne = currentRevision(draft).pages.filter((page) => page.page !== 2);

    const next = applyDraftPages(draft, withoutOne);

    expect(currentRevision(next).pageCount).toBe(2);
  });
});

describe("appendDraftRevision", () => {
  it("adds a new version without touching the previous one", () => {
    const draft = createDraftRecord({ id: "draft_1", innerTexts: ["一"] });
    const edited = currentRevision(draft).pages.map((page) =>
      page.kind === "inner" ? { ...page, text: "改写后的文字" } : page,
    );

    const next = appendDraftRevision(draft, edited, "2026-03-03T00:00:00.000Z");

    expect(next.revisions.map((item) => item.revision)).toEqual([1, 2]);
    expect(draft.revisions[0].pages[1].text).toBe("一");
    expect(currentRevision(next).pages[1].text).toBe("改写后的文字");
  });

  it("deduplicates unchanged content and keeps pinned versions outside the automatic window", () => {
    let draft = createDraftRecord({ id: "draft_1", innerTexts: ["一"] });
    expect(appendDraftRevision(draft).revisions).toHaveLength(1);
    draft = appendDraftRevision(draft, currentRevision(draft).pages.map(page => page.kind === "inner"
      ? { ...page, text: "钉住的内容", imageUrl: "/api/media/drafts/a/b/c.webp", imageStatus: "complete" as const }
      : page), undefined, { pinned: true });
    expect(draft.revisions[1].pinned).toBe(true);
    expect(draft.revisions[1].pages[1]).not.toHaveProperty("imageUrl");
    expect(draft.revisions[1].pages[1]).not.toHaveProperty("imageStatus");

    for (let index = 0; index < DRAFT_REVISION_LIMIT + 2; index += 1) {
      draft = appendDraftRevision(draft, currentRevision(draft).pages.map(page => page.kind === "inner"
        ? { ...page, text: `自动 ${index}` }
        : page));
    }
    expect(draft.revisions.some(revision => revision.pinned && revision.revision === 2)).toBe(true);
    expect(draft.revisions.filter(revision => !revision.pinned)).toHaveLength(DRAFT_REVISION_LIMIT);
  });

  it("keeps the newest revisions within the limit", () => {
    let draft = createDraftRecord({ id: "draft_1", innerTexts: ["一"] });
    for (let index = 0; index < DRAFT_REVISION_LIMIT + 3; index += 1) {
      const pages = currentRevision(draft).pages.map(page => page.kind === "inner"
        ? { ...page, text: `内容 ${index}` }
        : page);
      draft = appendDraftRevision(draft, pages);
    }

    expect(draft.revisions).toHaveLength(DRAFT_REVISION_LIMIT);
    expect(currentRevision(draft).revision).toBe(DRAFT_REVISION_LIMIT + 4);
  });
});

describe("restoreDraftRevision", () => {
  it("copies an old version into a new current version", () => {
    const draft = createDraftRecord({ id: "draft_1", innerTexts: ["第一版文字"] });
    const edited = currentRevision(draft).pages.map((page) =>
      page.kind === "inner" ? { ...page, text: "第二版文字" } : page,
    );
    const withSecond = appendDraftRevision(draft, edited);

    const restored = restoreDraftRevision(withSecond, 1);

    expect(restored.revisions.map((item) => item.revision)).toEqual([1, 2, 3]);
    expect(currentRevision(restored).pages[1].text).toBe("第一版文字");
    expect(withSecond.revisions[1].pages[1].text).toBe("第二版文字");
  });

  it("restores text and styles while inheriting the current illustration by page id", () => {
    const draft = createDraftRecord({ id: "draft_1", innerTexts: ["第一版文字"] });
    const edited = currentRevision(draft).pages.map(page => page.kind === "inner" ? {
      ...page,
      text: "第二版文字",
      imageUrl: "/api/media/drafts/alice/draft_1/page_1.webp",
      imageStatus: "complete" as const,
    } : page);
    const withSecond = appendDraftRevision({ ...draft, style: "cartoon", coverStyle: { ink: "#000000" } }, edited);

    const restored = restoreDraftRevision(withSecond, 1);

    expect(restored.style).toBe("watercolor");
    expect(restored.coverStyle).toBeUndefined();
    expect(currentRevision(restored).pages[1]).toMatchObject({
      text: "第一版文字",
      imageUrl: "/api/media/drafts/alice/draft_1/page_1.webp",
      imageStatus: "complete",
    });
  });

  it("ignores a revision that does not exist", () => {
    const draft = createDraftRecord({ id: "draft_1", innerTexts: ["一"] });

    expect(restoreDraftRevision(draft, 9)).toBe(draft);
  });
});

describe("draft characters", () => {
  it("adds characters without touching the revision history", () => {
    const draft = createDraftRecord({ id: "draft_1", innerTexts: ["一"] });
    const next = withAddedCharacters(
      draft,
      [{ id: "char_1", name: "小满", role: "child", source: "story" }],
      "2026-04-04T00:00:00.000Z",
    );

    expect(next.characters).toHaveLength(1);
    expect(next.revisions).toBe(draft.revisions);
    expect(currentRevision(next).revision).toBe(1);
    expect(next.updatedAt).toBe("2026-04-04T00:00:00.000Z");
  });

  it("does not rewrite the draft when the character already exists", () => {
    const draft = withAddedCharacters(createDraftRecord({ id: "draft_1", innerTexts: ["一"] }), [
      { id: "char_1", name: "小满", role: "child", source: "story" },
    ]);

    expect(
      withAddedCharacters(draft, [
        { id: "char_2", name: "小满", role: "child", source: "library" },
      ]),
    ).toBe(draft);
  });

  it("removes a character by id", () => {
    const withCast = withAddedCharacters(
      createDraftRecord({ id: "draft_1", innerTexts: ["一"] }),
      [
        { id: "char_1", name: "小满", role: "child", source: "story" },
        { id: "char_2", name: "妈妈", role: "parent", source: "story" },
      ],
    );

    const next = withRemovedCharacter(withCast, "char_1");

    expect(next.characters.map((character) => character.name)).toEqual(["妈妈"]);
  });

  it("leaves the draft untouched when the id is unknown", () => {
    const draft = createDraftRecord({ id: "draft_1", innerTexts: ["一"] });

    expect(withRemovedCharacter(draft, "missing")).toBe(draft);
  });
});

describe("renameDraftRecord", () => {
  it("trims and clamps the title", () => {
    const draft = createDraftRecord({ id: "draft_1", innerTexts: ["一"] });

    expect(renameDraftRecord(draft, "  新标题  ").title).toBe("新标题");
    expect(renameDraftRecord(draft, "长".repeat(60)).title).toHaveLength(41);
  });

  it("keeps the old title when the new one is blank", () => {
    const draft = createDraftRecord({ id: "draft_1", title: "旧标题", innerTexts: ["一"] });

    expect(renameDraftRecord(draft, "   ").title).toBe("旧标题");
  });
});
