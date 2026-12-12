import { describe, expect, it } from "vitest";
import { allowIpRequest } from "@/lib/request-rate-limit";

describe("open-source safety boundaries", () => {
  it("folds the client IP into per-route request limits", async () => {
    const prefix = `test-limit-${Date.now()}-${Math.random()}`;
    const options = {
      limit: 2,
      window: "1 h" as const,
      windowMs: 60 * 60 * 1000,
      prefix,
    };
    const request = (ip: string) =>
      new Request("http://localhost", { headers: { "x-real-ip": ip } });

    expect(await allowIpRequest(request("198.51.100.10"), options)).toBe(true);
    expect(await allowIpRequest(request("198.51.100.10"), options)).toBe(true);
    expect(await allowIpRequest(request("198.51.100.10"), options)).toBe(false);
    expect(await allowIpRequest(request("198.51.100.11"), options)).toBe(true);
  });
});
