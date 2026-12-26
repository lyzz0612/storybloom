/**
 * One page of narration.
 *
 * The server keeps synthesising after the browser that asked for it is gone:
 * narration is deduplicated by text while it runs and stored on disk when it
 * finishes, so a repeat request joins the run in flight (or reads the stored
 * file) without charging another generation. A phone that locks its screen or
 * changes network therefore only loses the connection, which is worth a retry
 * instead of a "朗读失败" the user cannot do anything about.
 */
const RETRY_DELAYS_MS = [1_000, 3_000];

export type NarrationRequestOptions = {
  signal?: AbortSignal;
  headers?: Record<string, string>;
  fetcher?: typeof fetch;
  wait?: (ms: number) => Promise<void>;
};

const defaultWait = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Browsers report a dropped connection as TypeError; aborts as DOMException. */
const dropped = (error: unknown) => error instanceof TypeError;

export async function requestNarrationAudio(
  input: Record<string, unknown>,
  options: NarrationRequestOptions = {},
): Promise<Response> {
  const fetcher = options.fetcher ?? fetch;
  const wait = options.wait ?? defaultWait;
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await fetcher("/api/audio", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...options.headers },
        body: JSON.stringify(input),
        ...(options.signal ? { signal: options.signal } : {}),
      });
    } catch (error) {
      // The caller gave up: unmounted, turned the page, or its own timeout.
      if (options.signal?.aborted) throw error;
      if (attempt >= RETRY_DELAYS_MS.length || !dropped(error)) throw error;
      await wait(RETRY_DELAYS_MS[attempt]);
      if (options.signal?.aborted) throw error;
    }
  }
}
