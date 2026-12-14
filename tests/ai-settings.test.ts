import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const candidate = { capability: "text", baseUrl: "https://test.invalid/v1/", model: "demo-text", apiKey: "private-key" };
let root: string;
const original = { ...process.env };

beforeEach(() => {
  vi.resetModules();
  root = mkdtempSync(join(tmpdir(), "sb-ai-probe-"));
  vi.stubEnv("STORYBLOOM_DB_PATH", join(root, "db.sqlite"));
  vi.stubEnv("STORYBLOOM_MASTER_KEY", "test-master-key");
  vi.stubEnv("STORY_TEXT_PROVIDER", "mock");
  vi.stubEnv("ADMIN_PASSWORD", "test-password");
  vi.stubEnv("ADMIN_COOKIE_SECRET", "test-admin-secret");
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ choices: [{ message: { content: '{"ok":true}' } }] })));
});

afterEach(async () => {
  (await import("@/lib/db/sqlite")).closeDatabase();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  for (const key of ["CPA_BASE_URL", "CPA_API_KEY", "STORY_TEXT_MODEL"]) {
    if (original[key] === undefined) delete process.env[key];
    else process.env[key] = original[key];
  }
  rmSync(root, { recursive: true, force: true });
});

describe("AI connection checks", () => {
  it("persists the probed values, not caller claims, and clears stale checks on reset or synchronous edits", async () => {
    const ai = await import("@/lib/admin/ai-settings");
    const db = await import("@/lib/db/sqlite");
    expect(() => ai.getTextConnection()).toThrow(/未配置/);
    const input = { ...candidate, capabilities: { structured: true, jsonMode: false } };
    await ai.probeAndSaveAiConnection(input);
    const text = ai.listAiConnections().find(item => item.capability === "text")!;
    expect(text.capabilities).toEqual({ structured: false, jsonMode: true, checkedAt: expect.any(String) });
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(db.getDatabase().prepare("SELECT * FROM app_settings").all())).not.toContain(candidate.apiKey);
    db.closeDatabase();
    expect(ai.hasStoredTextConnection()).toBe(true);
    expect(ai.getTextConnection()).toEqual({ baseUrl: "https://test.invalid/v1", apiKey: candidate.apiKey, model: candidate.model, capabilities: text.capabilities });
    ai.saveAiConnection({ ...candidate, model: "other" });
    expect(ai.getTextConnection().capabilities).toBeUndefined();
    await ai.probeAndSaveAiConnection(candidate);
    await ai.probeAndSaveAiConnection({ capability: "text", reset: true });
    expect(ai.hasStoredTextConnection()).toBe(false);
    expect(() => ai.getTextConnection()).toThrow(/未配置/);
    expect(db.getDatabase().prepare("SELECT * FROM app_settings WHERE key LIKE 'AI_TEXT_%'").all()).toEqual([]);
  });

  it("does not probe malformed input, unencrypted secrets, images or speech", async () => {
    const ai = await import("@/lib/admin/ai-settings");
    for (const invalid of [{ model: "" }, { baseUrl: "https://" }, { apiKey: "" }, { format: "openai-images" }]) {
      await expect(ai.probeAndSaveAiConnection({ ...candidate, ...invalid })).rejects.toMatchObject({ status: 400 });
    }
    await ai.probeAndSaveAiConnection({ ...candidate, capability: "image" });
    await ai.probeAndSaveAiConnection({ ...candidate, capability: "speech" });
    vi.stubEnv("STORYBLOOM_MASTER_KEY", "");
    await expect(ai.probeAndSaveAiConnection(candidate)).rejects.toMatchObject({ status: 503 });
    expect(fetch).not.toHaveBeenCalled();
    expect(ai.hasStoredTextConnection()).toBe(false);
  });

  it("keeps the previous endpoint and probe on unauthorized access, remote rejection or a transaction failure", async () => {
    const ai = await import("@/lib/admin/ai-settings");
    const { getDatabase } = await import("@/lib/db/sqlite");
    const { PUT } = await import("@/app/api/admin/ai/route");
    const { setAdminCookie } = await import("@/lib/admin/admin-session");
    const url = "http://localhost/api/admin/ai";
    const response = new NextResponse();
    setAdminCookie(response, new Request(url));
    const update = (cookie: string) => PUT(new Request(url, { method: "PUT", headers: { cookie }, body: JSON.stringify({ ...candidate, model: "bad" }) }));
    expect((await update("")).status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
    await ai.probeAndSaveAiConnection(candidate);
    const before = ai.getTextConnection();
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: candidate.apiKey }, { status: 401 }));
    const failed = await update(response.headers.get("set-cookie")!);
    expect(failed.status).toBe(502);
    expect(await failed.text()).not.toContain(candidate.apiKey);
    expect(ai.getTextConnection()).toEqual(before);
    getDatabase().exec(`CREATE TRIGGER reject_caps BEFORE INSERT ON app_settings WHEN NEW.key = 'AI_TEXT_JSON_CAPABILITIES'
      BEGIN SELECT RAISE(ABORT,'rollback'); END`);
    await expect(ai.probeAndSaveAiConnection({ ...candidate, model: "updated" })).rejects.toThrow(/rollback/);
    expect(ai.getTextConnection()).toEqual(before);
    expect(process.env.STORY_TEXT_MODEL).toBe(candidate.model);
    vi.stubEnv("STORYBLOOM_MASTER_KEY", "wrong-key");
    expect(() => ai.getTextConnection()).toThrow(/解密/);
    expect(ai.listAiConnections()[0].capabilities).toBeUndefined();
  });

  it("restores a configured env endpoint without borrowing the previous probe", async () => {
    vi.stubEnv("STORY_TEXT_PROVIDER", "cpa");
    vi.stubEnv("CPA_BASE_URL", "https://env.invalid/v1");
    vi.stubEnv("CPA_API_KEY", "env-key");
    vi.stubEnv("STORY_TEXT_MODEL", "env-text");
    const ai = await import("@/lib/admin/ai-settings");
    await ai.probeAndSaveAiConnection(candidate);
    await ai.probeAndSaveAiConnection({ capability: "text", reset: true });
    expect(ai.getTextConnection()).toEqual({ baseUrl: "https://env.invalid/v1", apiKey: "env-key", model: "env-text", capabilities: undefined });
  });

  it("stores an operator output limit, applies it as the request budget, and clears it on reset", async () => {
    const ai = await import("@/lib/admin/ai-settings");
    await ai.probeAndSaveAiConnection({ ...candidate, maxTokens: 6000 });
    expect(ai.listAiConnections()[0]).toMatchObject({ maxTokens: 6000 });
    expect(ai.getTextConnection()).toMatchObject({ maxTokens: 6000 });
    expect(process.env.STORY_TEXT_MAX_TOKENS).toBe("6000");
    // The probe itself must respect the same budget.
    const sent = vi.mocked(fetch).mock.calls.map(([, init]) => JSON.parse(String(init?.body)).max_tokens);
    expect(sent).toEqual([6000, 6000]);
    for (const invalid of ["0", "63", "1000001", "abc", "12.5"]) {
      await expect(ai.probeAndSaveAiConnection({ ...candidate, maxTokens: invalid })).rejects.toMatchObject({ status: 400 });
    }
    await ai.probeAndSaveAiConnection({ ...candidate, maxTokens: "" });
    expect(ai.getTextConnection().maxTokens).toBeUndefined();
    await ai.probeAndSaveAiConnection({ ...candidate, maxTokens: 4096 });
    expect(JSON.parse(String(vi.mocked(fetch).mock.calls.at(-1)![1]?.body)).max_tokens).toBe(4096);
    await ai.probeAndSaveAiConnection({ capability: "text", reset: true });
    expect(ai.getTextConnection).toThrow(/未配置/);
  });

  it("sends no max_tokens at all when no limit is configured", async () => {
    const ai = await import("@/lib/admin/ai-settings");
    await ai.probeAndSaveAiConnection(candidate);
    expect(ai.getTextConnection().maxTokens).toBeUndefined();
    for (const [, init] of vi.mocked(fetch).mock.calls) {
      expect(JSON.parse(String(init?.body))).not.toHaveProperty("max_tokens");
    }
  });
});
