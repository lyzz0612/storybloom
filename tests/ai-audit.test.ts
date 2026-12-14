import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";
import { closeDatabase, getDatabase } from "@/lib/db/sqlite";
import { readAiAudit, recordAiCall } from "@/lib/admin/ai-audit";
import { setAdminCookie } from "@/lib/admin/admin-session";
import { requestJson } from "@/lib/ai/json-chat";
import { GET } from "@/app/api/admin/audit/route";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "sb-audit-"));
  vi.stubEnv("STORYBLOOM_DB_PATH", join(root, "test.sqlite"));
  vi.stubEnv("ADMIN_PASSWORD", "sample-password");
  vi.stubEnv("ADMIN_COOKIE_SECRET", "test-only-secret-162f");
});
afterEach(() => {
  closeDatabase();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

it("physically limits each category to ten records across restarts", () => {
  for (let i = 0; i < 13; i++) {
    for (const category of ["storybook_board", "draft_board"]) {
      recordAiCall({ category, mode: "plain", started: Date.now(), model: "test", messages: [], output: `${category}-${i}`, error: null }, "secret");
    }
  }
  closeDatabase();
  expect(getDatabase().prepare("SELECT count(*) FROM ai_audit").pluck().get()).toBe(20);
  expect(readAiAudit("storybook_board").records.map(r => r.output)).toEqual(Array.from({ length: 10 }, (_, i) => `storybook_board-${12 - i}`));
  expect(readAiAudit("draft_board").records[0].output).toBe("draft_board-12");
});

it("records wire messages and unmodified pre-repair responses, omitting keys and photos", async () => {
  const raw = "  {ok:true,}\n";
  vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => Response.json({ choices: [{ message: { content: raw } }] })));
  const options = { connection: { model: "test", apiKey: "secret-test", baseUrl: "https://example.test" },
    name: "photo_character", schema: { type: "object" }, messages: [{ role: "user" as const, content: [
      { type: "text", text: "测试 secret-test" }, { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
    ] }] };
  expect(await requestJson({ ...options, validate: x => x })).toEqual({ ok: true });
  await expect(requestJson({ ...options, validate: () => { throw new Error("secret-test"); } })).rejects.toThrow("不符合");
  const { records } = readAiAudit("photo_character");
  expect(records[0].error).toContain("不符合");
  expect(records[1].output).toBe(raw);
  expect(records[1].messages[0].content).toContain("JSON Schema");
  expect(JSON.stringify(records)).not.toMatch(/secret-test|AAAA/);
});

it("requires an independent admin session and forbids caching", async () => {
  const url = "http://localhost/api/admin/audit";
  expect(GET(new Request(url, { headers: { cookie: "sb_session=ordinary" } })).status).toBe(401);
  const response = setAdminCookie(NextResponse.json({}), new Request(url));
  const headers = { cookie: response.headers.get("set-cookie")!.split(";")[0] };
  expect(GET(new Request(`${url}?category=constructor`, { headers })).status).toBe(400);
  const result = GET(new Request(url, { headers }));
  expect(result.status).toBe(200);
  expect(result.headers.get("cache-control")).toContain("no-store");
  expect((await result.json()).categories.map((c: { label: string }) => c.label)).toContain("重新分镜");
});
