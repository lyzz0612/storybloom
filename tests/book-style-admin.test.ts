import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDatabase } from "@/lib/db/sqlite";
import { setAdminCookie } from "@/lib/admin/admin-session";
import { createUser } from "@/lib/auth/users";
import { SESSION_COOKIE, signIn } from "@/lib/auth/session";
import {
  DELETE as styleDelete,
  GET as styleGet,
  POST as stylePost,
  PUT as stylePut,
} from "@/app/api/admin/style-presets/route";
import {
  DELETE as layoutDelete,
  GET as layoutGet,
  POST as layoutPost,
  PUT as layoutPut,
} from "@/app/api/admin/layout-presets/route";
import { GET as labelGet, PUT as labelPut } from "@/app/api/admin/book-label/route";
import { GET as stylesGet } from "@/app/api/book-styles/route";
import { STYLE_PRESET_SEEDS } from "@/lib/illustration-style-spines";

let root: string;
let adminCookie: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "storybloom-style-admin-"));
  vi.stubEnv("STORYBLOOM_DATA_DIR", root);
  vi.stubEnv("STORYBLOOM_DB_PATH", path.join(root, "db", "test.sqlite"));
  vi.stubEnv("STORYBLOOM_MEDIA_DIR", path.join(root, "media"));
  vi.stubEnv("ADMIN_PASSWORD", "admin-pass-123");
  vi.stubEnv("ADMIN_COOKIE_SECRET", "cookie-secret-0123456789");
  adminCookie = setAdminCookie(NextResponse.json({}), new Request("http://127.0.0.1/"))
    .cookies.get("sb_admin")!.value;
});

afterEach(async () => {
  closeDatabase();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

function adminRequest(url: string, init?: RequestInit) {
  return new Request(url, {
    ...init,
    headers: { ...(init?.headers || {}), cookie: `sb_admin=${adminCookie}` },
  });
}

const styleBody = { name: "新画风", spine: "s", styleLock: "l", palette: "p" };
const layoutBody = {
  name: "新式样", paper: "#112233", ink: "#223344", accent: "#334455", font: "sans",
  sizes: { body: 13, coverTitle: 30, coverSummary: 10, backText: 14, brand: 9 },
};

describe("admin style preset routes", () => {
  it("rejects non-admin requests", async () => {
    expect((await styleGet(new Request("http://127.0.0.1/api/admin/style-presets"))).status).toBe(401);
    expect((await layoutGet(new Request("http://127.0.0.1/api/admin/layout-presets"))).status).toBe(401);
    expect((await labelGet(new Request("http://127.0.0.1/api/admin/book-label"))).status).toBe(401);
  });

  it("reads, creates, updates, deletes, and resets style presets", async () => {
    const listed = await styleGet(adminRequest("http://127.0.0.1/api/admin/style-presets"));
    expect(listed.status).toBe(200);
    expect((await listed.json()).presets.map((preset: { id: string }) => preset.id)).toEqual([
      "watercolor", "cartoon", "fairytale",
    ]);

    const created = await stylePost(adminRequest("http://127.0.0.1/api/admin/style-presets", {
      method: "POST", body: JSON.stringify(styleBody),
    }));
    expect(created.status).toBe(200);
    const createdList = (await created.json()).presets as Array<{ id: string; name: string }>;
    const custom = createdList.find((preset) => preset.name === styleBody.name)!;
    expect(custom).toBeTruthy();

    const updated = await stylePut(adminRequest("http://127.0.0.1/api/admin/style-presets", {
      method: "PUT", body: JSON.stringify({ ...styleBody, id: custom.id, name: "改名" }),
    }));
    expect(updated.status).toBe(200);
    expect((await updated.json()).presets.find((preset: { id: string }) => preset.id === custom.id).name).toBe("改名");

    const invalid = await stylePost(adminRequest("http://127.0.0.1/api/admin/style-presets", {
      method: "POST", body: JSON.stringify({ ...styleBody, name: "" }),
    }));
    expect(invalid.status).toBe(400);

    const seed = STYLE_PRESET_SEEDS.find((preset) => preset.id === "watercolor")!;
    const edited = await stylePut(adminRequest("http://127.0.0.1/api/admin/style-presets", {
      method: "PUT", body: JSON.stringify({ ...styleBody, id: "watercolor", spine: "changed" }),
    }));
    expect(edited.status).toBe(200);
    const reset = await stylePut(adminRequest("http://127.0.0.1/api/admin/style-presets", {
      method: "PUT", body: JSON.stringify({ id: "watercolor", reset: true }),
    }));
    expect((await reset.json()).presets.find((preset: { id: string }) => preset.id === "watercolor").spine)
      .toBe(seed.spine);

    const defaultDelete = await styleDelete(adminRequest("http://127.0.0.1/api/admin/style-presets?id=watercolor", {
      method: "DELETE",
    }));
    expect(defaultDelete.status).toBe(400);

    const deleted = await styleDelete(adminRequest(`http://127.0.0.1/api/admin/style-presets?id=${custom.id}`, {
      method: "DELETE",
    }));
    expect(deleted.status).toBe(200);
    expect((await deleted.json()).presets.some((preset: { id: string }) => preset.id === custom.id)).toBe(false);
  });

  it("manages layout presets with validation", async () => {
    const invalid = await layoutPost(adminRequest("http://127.0.0.1/api/admin/layout-presets", {
      method: "POST", body: JSON.stringify({ ...layoutBody, paper: "blue" }),
    }));
    expect(invalid.status).toBe(400);

    const created = await layoutPost(adminRequest("http://127.0.0.1/api/admin/layout-presets", {
      method: "POST", body: JSON.stringify(layoutBody),
    }));
    expect(created.status).toBe(200);
    const custom = (await created.json()).presets.find((preset: { name: string }) => preset.name === layoutBody.name);
    expect(custom).toMatchObject({ paper: "#112233", font: "sans", sizes: layoutBody.sizes });

    const updated = await layoutPut(adminRequest("http://127.0.0.1/api/admin/layout-presets", {
      method: "PUT", body: JSON.stringify({ ...layoutBody, id: custom.id, name: "改版式" }),
    }));
    expect((await updated.json()).presets.find((preset: { id: string }) => preset.id === custom.id).name).toBe("改版式");

    const reset = await layoutPut(adminRequest("http://127.0.0.1/api/admin/layout-presets", {
      method: "PUT", body: JSON.stringify({ id: "warm", reset: true }),
    }));
    expect((await reset.json()).presets.find((preset: { id: string }) => preset.id === "warm").paper).toBe("#faf7ef");

    const defaultDelete = await layoutDelete(adminRequest("http://127.0.0.1/api/admin/layout-presets?id=default", {
      method: "DELETE",
    }));
    expect(defaultDelete.status).toBe(400);

    const deleted = await layoutDelete(adminRequest(`http://127.0.0.1/api/admin/layout-presets?id=${custom.id}`, {
      method: "DELETE",
    }));
    expect(deleted.status).toBe(200);
    expect((await deleted.json()).presets.some((preset: { id: string }) => preset.id === custom.id)).toBe(false);
  });

  it("reads and saves the label", async () => {
    const initial = await labelGet(adminRequest("http://127.0.0.1/api/admin/book-label"));
    expect((await initial.json()).label).toEqual({ text: "StoryBloom", note: "家庭自制绘本" });

    const saved = await labelPut(adminRequest("http://127.0.0.1/api/admin/book-label", {
      method: "PUT", body: JSON.stringify({ text: "我的书房", note: "" }),
    }));
    expect(saved.status).toBe(200);
    expect((await saved.json()).label).toEqual({ text: "我的书房", note: "" });

    const reordered = await labelGet(adminRequest("http://127.0.0.1/api/admin/book-label"));
    expect((await reordered.json()).label).toEqual({ text: "我的书房", note: "" });

    const invalid = await labelPut(adminRequest("http://127.0.0.1/api/admin/book-label", {
      method: "PUT", body: JSON.stringify({ text: "x".repeat(41) }),
    }));
    expect(invalid.status).toBe(400);
  });

  it("saves the per-element cover/back defaults with validation", async () => {
    const saved = await labelPut(adminRequest("http://127.0.0.1/api/admin/book-label", {
      method: "PUT",
      body: JSON.stringify({
        elements: {
          cover: { coverTitle: { x: 30, y: 25, color: "#abcdef", size: 40 } },
          back: { backNote: { size: 12, text: "封底悄悄话" } },
        },
      }),
    }));
    expect(saved.status).toBe(200);
    const savedBody = await saved.json();
    expect(savedBody.elements.cover.coverTitle).toMatchObject({ x: 30, y: 25, color: "#abcdef" });
    expect(savedBody.elements.back.backNote).toMatchObject({ size: 12, text: "封底悄悄话" });

    const reread = await labelGet(adminRequest("http://127.0.0.1/api/admin/book-label"));
    expect((await reread.json()).elements.cover.coverTitle.x).toBe(30);

    const outOfRange = await labelPut(adminRequest("http://127.0.0.1/api/admin/book-label", {
      method: "PUT", body: JSON.stringify({ elements: { cover: { coverTitle: { x: 120 } } } }),
    }));
    expect(outOfRange.status).toBe(400);
    expect((await (await labelGet(adminRequest("http://127.0.0.1/api/admin/book-label"))).json())
      .elements.cover.coverTitle.x).toBe(30);
  });
});

describe("public book style options", () => {
  it("requires a user session and reflects admin edits", async () => {
    expect((await stylesGet(new Request("http://127.0.0.1/api/book-styles"))).status).toBe(401);

    const user = { username: "reader", password: "TestStyles123" };
    await createUser(user);
    const session = await signIn(user.username, user.password);
    const headers = { cookie: `${SESSION_COOKIE}=${session!.token}` };

    const first = await stylesGet(new Request("http://127.0.0.1/api/book-styles", { headers }));
    expect(first.status).toBe(200);
    const firstBody = await first.json();
    expect(firstBody.styles.find((item: { id: string }) => item.id === "watercolor").name).toBe("水彩");
    expect(firstBody.layouts.find((item: { id: string }) => item.id === "default").tokens.sizes.body).toBe(14);

    await stylePut(adminRequest("http://127.0.0.1/api/admin/style-presets", {
      method: "PUT", body: JSON.stringify({ ...styleBody, id: "watercolor", name: "新水彩" }),
    }));
    const second = await stylesGet(new Request("http://127.0.0.1/api/book-styles", { headers }));
    expect((await second.json()).styles.find((item: { id: string }) => item.id === "watercolor").name).toBe("新水彩");
  });
});
