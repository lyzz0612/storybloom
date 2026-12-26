/**
 * Follows one background text task (board rebuild, page description, cast
 * recognition).
 *
 * Polling instead of holding a request open is the whole point: locking the
 * screen, leaving the tab or losing the network only pauses this loop, while
 * the server keeps generating. The caller decides when to stop.
 */
export const TEXT_TASK_POLL_INTERVAL_MS = 2_000;
const MAX_POLL_INTERVAL_MS = 10_000;
const POLL_TIMEOUT_MS = 15 * 60 * 1000;

type PollOptions = {
  isActive: () => boolean;
  fetcher?: typeof fetch;
  wait?: (ms: number) => Promise<void>;
  now?: () => number;
};

const defaultWait = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function pollTextTask<T>(
  url: string,
  options: PollOptions,
): Promise<T> {
  const fetcher = options.fetcher ?? fetch;
  const wait = options.wait ?? defaultWait;
  const now = options.now ?? Date.now;
  const deadline = now() + POLL_TIMEOUT_MS;
  let delay = TEXT_TASK_POLL_INTERVAL_MS;

  while (options.isActive() && now() < deadline) {
    await wait(delay);
    if (!options.isActive()) break;

    const response = await fetcher(url, { cache: "no-store" }).catch(() => null);
    if (!response) {
      delay = Math.min(delay * 2, MAX_POLL_INTERVAL_MS);
      continue;
    }
    const body = (await response.json().catch(() => null)) as
      | ({ status?: string; error?: string } & Partial<T>)
      | null;

    if (response.status === 202 || body?.status === "pending") {
      delay = TEXT_TASK_POLL_INTERVAL_MS;
      continue;
    }
    // A restarted process or a transient gateway error is worth another try;
    // the task row is the source of truth, not this one response.
    if (!response.ok && response.status >= 500) {
      delay = Math.min(delay * 2, MAX_POLL_INTERVAL_MS);
      continue;
    }
    if (!response.ok) {
      throw new Error(body?.error || "生成状态查询失败，请稍后重试。");
    }
    if (body?.status === "complete") return body as T;
    throw new Error(body?.error || "这次生成没有成功，请重试。");
  }

  if (!options.isActive()) {
    throw new DOMException("已离开页面。", "AbortError");
  }
  throw new Error("生成超时，请重试。");
}
