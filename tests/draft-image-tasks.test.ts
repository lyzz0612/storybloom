import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDatabase } from "@/lib/db/sqlite";
import { createAiTask, getAiTask } from "@/lib/ai-tasks/ai-task-store";
import { hashIllustrationInput, type DraftIllustrationInput } from "@/lib/draft-illustration-task";
import {
  beginDraftPageGeneration,
  commitDraftPageImage,
  createDraft,
  failDraftPageImage,
  getDraft,
  updateDraft,
} from "@/lib/drafts/draft-store";
import { currentRevision, type DraftPage } from "@/lib/drafts/draft-model";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "storybloom-draft-images-"));
  vi.stubEnv("STORYBLOOM_DATA_DIR", root);
  vi.stubEnv("STORYBLOOM_DB_PATH", path.join(root, "test.sqlite"));
  vi.stubEnv("STORYBLOOM_MEDIA_DIR", path.join(root, "media"));
});

afterEach(async () => {
  closeDatabase();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

const IMAGE = "data:image/webp;base64,UklGRg==";

function setup() {
  const draft = createDraft("alice", { title: "月亮", innerTexts: ["月亮"] })!;
  const page = currentRevision(draft).pages[1];
  const task = createAiTask({
    userId: "alice",
    kind: "draft_illustration",
    targetId: draft.id,
    pageId: page.id,
    payload: {},
  });
  beginDraftPageGeneration({
    userId: "alice",
    draftId: draft.id,
    pageId: page.id,
    jobId: task.id,
  });
  return { draftId: draft.id, pageId: page.id, taskId: task.id };
}

function page(draftId: string, pageId: string): DraftPage {
  return currentRevision(getDraft("alice", draftId)!).pages.find((p) => p.id === pageId)!;
}

describe("draft page image tasks", () => {
  it("publishes only the attempt that still owns the page", () => {
    const { draftId, pageId, taskId } = setup();
    expect(page(draftId, pageId).imageStatus).toBe("pending");
    expect(page(draftId, pageId).imageJobId).toBe(taskId);

    expect(
      commitDraftPageImage({
        userId: "alice",
        draftId,
        pageId,
        jobId: "another-task",
        imageUrl: IMAGE,
      }),
    ).toBe(false);
    expect(page(draftId, pageId).imageStatus).toBe("pending");

    expect(
      commitDraftPageImage({ userId: "alice", draftId, pageId, jobId: taskId, imageUrl: IMAGE }),
    ).toBe(true);
    const committed = page(draftId, pageId);
    expect(committed.imageStatus).toBe("complete");
    expect(committed.imageUrl).toBe(IMAGE);
    expect(committed.imageJobId).toBeUndefined();
  });

  it("keeps the picture but records that the page text moved on", () => {
    const { draftId, pageId, taskId } = setup();
    expect(
      commitDraftPageImage({
        userId: "alice",
        draftId,
        pageId,
        jobId: taskId,
        imageUrl: IMAGE,
        warning: "页面文字已修改，插画可能与当前内容不符。",
      }),
    ).toBe(true);
    const committed = page(draftId, pageId);
    expect(committed.imageStatus).toBe("complete");
    expect(committed.imageError).toBe("页面文字已修改，插画可能与当前内容不符。");
  });

  it("ignores a late failure from an attempt that no longer owns the page", () => {
    const { draftId, pageId, taskId } = setup();
    expect(
      failDraftPageImage({
        userId: "alice",
        draftId,
        pageId,
        jobId: "another-task",
        error: "失败",
      }),
    ).toBe(false);
    expect(page(draftId, pageId).imageStatus).toBe("pending");

    expect(
      failDraftPageImage({ userId: "alice", draftId, pageId, jobId: taskId, error: "失败" }),
    ).toBe(true);
    const failed = page(draftId, pageId);
    expect(failed.imageStatus).toBe("failed");
    expect(failed.imageError).toBe("失败");
  });

  it("retires the attempt when the draft replaces its pages", () => {
    const { draftId, taskId } = setup();
    const draft = getDraft("alice", draftId)!;
    const pages = currentRevision(draft).pages.map((item) =>
      item.imageJobId ? { ...item, text: "改过的文字" } : item,
    );
    updateDraft("alice", draftId, { pages });
    expect(getAiTask("alice", taskId)!.status).toBe("cancelled");
  });
});

describe("page edits and running attempts", () => {
  function startPage(draftId: string, position: number, description: string) {
    const draft = getDraft("alice", draftId)!;
    const target = currentRevision(draft).pages[position];
    const task = createAiTask({
      userId: "alice",
      kind: "draft_illustration",
      targetId: draftId,
      pageId: target.id,
      payload: {
        draftId, pageKind: target.kind, page: target.page,
        innerPageCount: currentRevision(draft).pageCount, title: draft.title,
        text: target.text, description, style: draft.style, characters: draft.characters,
      },
    });
    beginDraftPageGeneration({ userId: "alice", draftId, pageId: target.id, jobId: task.id });
    return task;
  }

  function editDescription(draftId: string, position: number, description: string) {
    const target = currentRevision(getDraft("alice", draftId)!).pages[position];
    updateDraft("alice", draftId, {
      pageTexts: [{ id: target.id, text: target.text, description }],
    });
  }

  it("keeps the other pages drawing when one description changes", () => {
    const draft = createDraft("alice", { title: "月亮", innerTexts: ["月亮", "星星"] })!;
    const first = startPage(draft.id, 1, "");
    const second = startPage(draft.id, 2, "星星挂在树梢");

    editDescription(draft.id, 2, "星星落进湖里");

    expect(getAiTask("alice", first.id)!.status).toBe("queued");
    expect(page(draft.id, first.pageId!).imageStatus).toBe("pending");
    expect(getAiTask("alice", second.id)!.status).toBe("cancelled");
    expect(page(draft.id, second.pageId!)).toMatchObject({
      imageStatus: "failed",
      imageError: "这一页的内容已修改，本次生成已取消。",
    });
  });

  it("keeps an attempt that already drew the text being saved", () => {
    const draft = createDraft("alice", { title: "月亮", innerTexts: ["月亮", "星星"] })!;
    const description = "五岁女孩站在窗边看月亮";

    // The request carries the description the autosave persists a moment later.
    const task = startPage(draft.id, 1, description);
    editDescription(draft.id, 1, description);

    expect(getAiTask("alice", task.id)!.status).toBe("queued");
    expect(page(draft.id, task.pageId!).imageStatus).toBe("pending");

    editDescription(draft.id, 1, "五岁女孩趴在窗台上看月亮");

    expect(getAiTask("alice", task.id)!.status).toBe("cancelled");
  });
});

describe("illustration input fingerprint", () => {
  const input: DraftIllustrationInput = {
    draftId: "draft_1",
    pageKind: "inner",
    page: 1,
    innerPageCount: 4,
    title: "月亮",
    text: "月亮出来了",
    description: "",
    style: "watercolor",
    characters: [],
  };

  it("changes only when something that shapes the picture changes", () => {
    const base = hashIllustrationInput(input);
    expect(hashIllustrationInput({ ...input, draftId: "other" })).toBe(base);
    expect(hashIllustrationInput({ ...input, text: "月亮落下了" })).not.toBe(base);
    expect(hashIllustrationInput({ ...input, style: "cartoon" })).not.toBe(base);
  });
});
