import { describe, expect, it, vi } from "vitest";
import {
  applyDraftPages,
  createDraftRecord,
  currentRevision,
  pageCharacters,
  withRecognizedCharacters,
} from "@/lib/drafts/draft-model";
import { illustrationInput, SaveQueue, textChanges, unfinishedPages, updatePage } from "@/features/draft/workspace/editing";
import {
  NEW_BOOK_TARGET,
  defaultPublishTarget,
  publishTargetOptions,
} from "@/features/draft/workspace/publishing";
import type { PublishedBook } from "@/lib/books/book-model";

function book(id: string, title: string, draftId?: string, updatedAt = "2026-01-01T00:00:00.000Z") {
  return { id, title, updatedAt, ...(draftId ? { draftId } : {}) } as PublishedBook;
}

describe("draft workspace", () => {
  it("only retries the failed page, even if the user reordered pages or edited text during generation", () => {
    const draft = createDraftRecord({ innerTexts: ["春", "夏"] });
    const [cover, first, second, back] = currentRevision(draft).pages;
    const failed = updatePage(draft, first.id, { imageStatus: "failed" });
    const retry = updatePage(failed, first.id, { imageStatus: "pending" });
    const moved = applyDraftPages(retry, [cover, { ...second, page: 1 }, { ...currentRevision(retry).pages[1], page: 2, text: "春天" }, back]);
    const complete = updatePage(moved, first.id, { imageUrl: "example", imageStatus: "complete" });
    const pages = currentRevision(complete).pages;
    expect(pages[2]).toEqual({ ...first, page: 2, text: "春天", imageUrl: "example", imageStatus: "complete" });
    expect(pages[1]).toEqual({ ...second, page: 1 });
    expect(unfinishedPages(pages)).toEqual(["封面", "第 1 页", "封底"]);
    expect(updatePage(complete, "deleted", { imageStatus: "failed" })).toBe(complete);
  });

  it("persists page cast changes and sends only selected characters to illustration", () => {
    const draft = createDraftRecord({ innerTexts: ["小满和妈妈出门。"] });
    draft.characters = [
      { id: "char_child", name: "小满", role: "child", source: "story" },
      { id: "char_mom", name: "妈妈", role: "parent", source: "story" },
    ];
    const target = currentRevision(draft).pages[1];
    const changed = updatePage(draft, target.id, { characterIds: ["char_mom"] });

    expect(textChanges(draft, changed)).toEqual([{
      id: target.id,
      text: target.text,
      description: target.description,
      characterIds: ["char_mom"],
    }]);
    expect(pageCharacters(changed, currentRevision(changed).pages[1]).map(character => character.name)).toEqual(["妈妈"]);
    expect(illustrationInput(changed, currentRevision(changed).pages[1]).characters.map(character => character.name)).toEqual(["妈妈"]);

    const legacyPage = { ...target, characterIds: undefined };
    expect(illustrationInput(draft, legacyPage).characters).toHaveLength(2);
  });

  it("applies recognized page appearances without losing renames or manual selections", () => {
    const draft = createDraftRecord({ innerTexts: ["妈妈看着窗外。", "小满跑进来。"] });
    draft.characters = [
      {
        id: "char_child",
        name: "满满",
        recognizedName: "小满",
        role: "child",
        source: "story",
        referenceImage: { bucket: "character-references", path: "alice/draft/child.webp", source: "uploaded" },
      },
      { id: "char_robot", name: "机器人", role: "other", source: "manual" },
    ];
    const pages = currentRevision(draft).pages.map(page => ({ ...page, characterIds: ["char_child", "char_robot"] }));
    const selected = applyDraftPages(draft, pages);
    const next = withRecognizedCharacters(selected, [
      { name: "小满", role: "child", appearance: "短发", pages: [2] },
    ]);
    const nextPages = currentRevision(next).pages;

    expect(next.characters.map(character => character.name)).toEqual(["满满", "机器人"]);
    expect(next.characters[0].referenceImage).toEqual(draft.characters[0].referenceImage);
    expect(nextPages[0].characterIds).toEqual(["char_child", "char_robot"]);
    expect(nextPages[1].characterIds).toEqual(["char_robot"]);
    expect(nextPages[2].characterIds).toEqual(["char_robot", "char_child"]);
    expect(nextPages[3].characterIds).toEqual(["char_child", "char_robot"]);
  });

  it("offers only replaceable books and preselects the draft's own book", () => {
    const options = publishTargetOptions([
      book("book-other-draft", "别人的草稿书", "draft-2", "2026-03-01T00:00:00.000Z"),
      book("bound-book", "小船", "draft-1", "2026-01-01T00:00:00.000Z"),
      book("loose-book", "海边", undefined, "2026-02-01T00:00:00.000Z"),
    ], "draft-1");

    expect(options.map(option => option.id)).toEqual(["bound-book", "loose-book"]);
    expect(options[0]).toMatchObject({ title: "小船", code: "bound-bo", bound: true });
    expect(options[1]).toMatchObject({ title: "海边", bound: false });
    expect(defaultPublishTarget(options)).toBe("bound-book");
  });

  it("defaults to a new book when the draft never produced one", () => {
    const options = publishTargetOptions([book("loose-book", "海边")], "draft-1");
    expect(options).toHaveLength(1);
    expect(defaultPublishTarget(options)).toBe(NEW_BOOK_TARGET);
    expect(defaultPublishTarget([])).toBe(NEW_BOOK_TARGET);
  });

  it("serializes in-flight saves and only writes the last pending value", async () => {
    const draft = createDraftRecord({ innerTexts: ["故事"] });
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const write = vi.fn(async () => gate);
    const queue = new SaveQueue(write, vi.fn());
    queue.schedule(draft);
    const pending = queue.flush();
    queue.schedule({ ...draft, title: "旧标题" });
    queue.schedule({ ...draft, title: "新标题" });
    expect(write).toHaveBeenCalledTimes(1);
    release();
    await pending;
    await queue.flush();
    expect(write).toHaveBeenCalledTimes(2);
    expect(write).toHaveBeenLastCalledWith({ ...draft, title: "新标题" });
  });
});
