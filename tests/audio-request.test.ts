import { describe, expect, it, vi } from "vitest";
import { requestNarrationAudio } from "@/lib/audio-request";

const wait = () => vi.fn(async () => undefined);
const ok = () => new Response("{}", { status: 200 });

describe("narration requests", () => {
  it("retries a connection the phone dropped instead of failing the page", async () => {
    const fetcher = vi.fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(ok());
    const pause = wait();

    expect(await requestNarrationAudio({ text: "你好" }, { fetcher, wait: pause })).toHaveProperty("status", 200);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(pause).toHaveBeenCalledWith(1_000);
    expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body)).text).toBe("你好");
  });

  it("gives up after the last attempt", async () => {
    const fetcher = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(requestNarrationAudio({ text: "你好" }, { fetcher, wait: wait() }))
      .rejects.toThrow("Failed to fetch");
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("does not retry an answered request or a caller that gave up", async () => {
    const rejected = vi.fn().mockResolvedValue(new Response("{}", { status: 429 }));
    expect((await requestNarrationAudio({ text: "你好" }, { fetcher: rejected, wait: wait() })).status).toBe(429);
    expect(rejected).toHaveBeenCalledTimes(1);

    const controller = new AbortController();
    controller.abort();
    const cancelled = vi.fn().mockRejectedValue(new DOMException("已停止。", "AbortError"));
    await expect(requestNarrationAudio({ text: "你好" }, {
      fetcher: cancelled, signal: controller.signal, wait: wait(),
    })).rejects.toThrow("已停止。");
    expect(cancelled).toHaveBeenCalledTimes(1);
  });
});
