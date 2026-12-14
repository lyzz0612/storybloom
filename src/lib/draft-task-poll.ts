import type { DraftPage } from "@/lib/drafts/draft-model";

/**
 * Follows one background illustration task.
 *
 * Polling instead of holding the request open is the whole point: the page can
 * be closed, the tab suspended, or the network dropped, and the server keeps
 * working. The caller only decides when to stop (unmount, another page, user
 * navigated away).
 */
export const DRAFT_TASK_POLL_INTERVAL_MS = 2_000;
const MAX_POLL_INTERVAL_MS = 10_000;
const POLL_TIMEOUT_MS = 6 * 60 * 1000;

export type DraftTaskPollResult =
  | { status: "complete"; page: DraftPage }
  | { status: "failed"; error: string };

type PollOptions = {
  isActive: () => boolean;
  fetcher?: typeof fetch;
  wait?: (ms: number) => Promise<void>;
  now?: () => number;
};

const defaultWait = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function pollDraftIllustrationTask(
  taskId: string,
  options: PollOptions,
): Promise<DraftTaskPollResult> {
  const fetcher = options.fetcher ?? fetch;
  const wait = options.wait ?? defaultWait;
  const now = options.now ?? Date.now;
  const deadline = now() + POLL_TIMEOUT_MS;
  const url = `/api/draft-illustration?taskId=${encodeURIComponent(taskId)}`;
  let delay = DRAFT_TASK_POLL_INTERVAL_MS;

  while (options.isActive() && now() < deadline) {
    await wait(delay);
    if (!options.isActive()) break;

    const response = await fetcher(url, { cache: "no-store" }).catch(() => null);
    if (!response) {
      delay = Math.min(delay * 2, MAX_POLL_INTERVAL_MS);
      continue;
    }
    const body = (await response.json().catch(() => null)) as
      | { status?: string; page?: DraftPage; error?: string }
      | null;

    if (response.status === 202 || body?.status === "pending") {
      delay = DRAFT_TASK_POLL_INTERVAL_MS;
      continue;
    }
    if (!response.ok && response.status >= 500) {
      delay = Math.min(delay * 2, MAX_POLL_INTERVAL_MS);
      continue;
    }
    if (body?.status === "complete" && body.page) {
      return { status: "complete", page: body.page };
    }
    if (!response.ok) {
      throw new Error(body?.error || "插图状态查询失败。");
    }
    return {
      status: "failed",
      error: body?.error || "这一页的插画没有生成成功，请稍后再试。",
    };
  }

  if (!options.isActive()) {
    throw new DOMException("已离开页面。", "AbortError");
  }
  throw new Error("插图生成超时，请重试本页。");
}
