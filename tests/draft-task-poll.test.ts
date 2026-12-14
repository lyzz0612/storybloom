import { describe, expect, it, vi } from "vitest";
import { pollDraftIllustrationTask } from "@/lib/draft-task-poll";
import type { DraftPage } from "@/lib/drafts/draft-model";

const page: DraftPage = {
  id: "page_1",
  kind: "inner",
  page: 1,
  text: "月亮",
  description: "",
  imageUrl: "data:image/webp;base64,UklGRg==",
  imageStatus: "complete",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const immediate = { wait: async () => {}, now: () => 0 };

describe("draft illustration polling", () => {
  it("keeps polling while the server reports the task as pending", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(json({ status: "pending" }, 202))
      .mockResolvedValueOnce(json({ status: "pending" }, 202))
      .mockResolvedValueOnce(json({ status: "complete", page }));

    await expect(
      pollDraftIllustrationTask("task-1", { ...immediate, isActive: () => true, fetcher }),
    ).resolves.toEqual({ status: "complete", page });
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("reports a failed task without throwing", async () => {
    const fetcher = vi.fn().mockResolvedValue(json({ status: "failed", error: "重试本页" }));
    await expect(
      pollDraftIllustrationTask("task-1", { ...immediate, isActive: () => true, fetcher }),
    ).resolves.toEqual({ status: "failed", error: "重试本页" });
  });

  it("rides out a transient server error", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(json({ error: "boom" }, 503))
      .mockResolvedValueOnce(json({ status: "complete", page }));
    await expect(
      pollDraftIllustrationTask("task-1", { ...immediate, isActive: () => true, fetcher }),
    ).resolves.toEqual({ status: "complete", page });
  });

  it("stops when the caller goes away", async () => {
    const fetcher = vi.fn();
    let active = true;
    const result = pollDraftIllustrationTask("task-1", {
      ...immediate,
      isActive: () => active,
      fetcher,
      wait: async () => { active = false; },
    });
    await expect(result).rejects.toMatchObject({ name: "AbortError" });
    expect(fetcher).not.toHaveBeenCalled();
  });
});
