import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { closeDatabase, getDatabase } from "@/lib/db/sqlite";
import { createUser } from "@/lib/auth/users";
import { signIn, SESSION_COOKIE } from "@/lib/auth/session";
import * as collection from "@/app/api/inspirations/route";
import * as item from "@/app/api/inspirations/[id]/route";
import { GET as getMedia } from "@/app/api/media/[bucket]/[...path]/route";
import { createInspiration, deleteInspiration, getInspiration, listInspirations, updateInspiration } from "@/lib/inspirations/inspiration-store";

const input = { childName: "小满", occurredOn: "2024-02-29", statement: "第一次骑车" };
let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "storybloom-inspiration-"));
  vi.stubEnv("STORYBLOOM_DATA_DIR", root);
  vi.stubEnv("STORYBLOOM_DB_PATH", path.join(root, "db", "test.sqlite"));
  vi.stubEnv("STORYBLOOM_MEDIA_DIR", path.join(root, "media"));
});

afterEach(async () => {
  closeDatabase();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

async function image() {
  const bytes = await sharp({ create: { width: 4, height: 4, channels: 3, background: "red" } }).png().toBuffer();
  return { name: "现场.png", dataUrl: `data:image/png;base64,${bytes.toString("base64")}` };
}

it("validates the actual calendar date and bounded nonempty fields", async () => {
  for (const patch of [{ occurredOn: "2023-02-29" }, { statement: " " }, { statement: "a".repeat(301) }, { childName: "" }]) {
    await expect(createInspiration("a", { ...input, ...patch })).rejects.toThrow();
  }
  expect(listInspirations("a")).toEqual([]);
});

it("persists details across restarts, orders by event date and isolates owners", async () => {
  const record = await createInspiration("a", { ...input, facts: "晴天", allowedImaginations: "飞翔" });
  await createInspiration("a", { ...input, occurredOn: "2023-12-01" });
  closeDatabase();
  expect(listInspirations("a")[0]).toEqual(record);
  expect(listInspirations("b")).toEqual([]);
  expect(getInspiration("b", record.id)).toBeNull();
  expect(await updateInspiration("b", record.id, { note: "覆盖" })).toBeNull();
  expect(await deleteInspiration("b", record.id)).toBe(false);
  expect(getInspiration("a", record.id)).toEqual(record);
});

it("keeps only owned photos, rolls back invalid uploads and removes files on deletion", async () => {
  const upload = await image();
  const record = await createInspiration("a", { ...input, photos: [upload, upload] });
  const dir = path.join(root, "media", "inspiration-photos", "a", record.id);
  const [first, second] = record.photos;
  const changed = await updateInspiration("a", record.id, { note: "补充" });
  expect(changed?.photos).toEqual(record.photos);
  const retained = await updateInspiration("a", record.id, { photos: [{ id: second.id }] });
  expect(retained?.photos).toEqual([second]);
  const other = await createInspiration("b", input);
  await expect(updateInspiration("b", other.id, { photos: [second] })).rejects.toThrow();
  await expect(updateInspiration("a", record.id, { photos: [upload, first] })).rejects.toThrow();
  await expect(updateInspiration("a", record.id, { photos: [{ dataUrl: "data:image/png;base64,AAAA" }] })).rejects.toThrow();
  expect(await readdir(dir)).toEqual([`${second.id}.webp`]);
  expect(await deleteInspiration("a", record.id)).toBe(true);
  await expect(readdir(dir)).rejects.toMatchObject({ code: "ENOENT" });
  expect(getDatabase().prepare("SELECT id FROM inspiration_photos").all()).toEqual([]);
});

it("requires a session before reading or decoding request bodies on every route", async () => {
  const req = new Request("http://localhost/api/inspirations");
  const context = { params: Promise.resolve({ id: "missing" }) };
  for (const handler of [collection.GET, collection.POST, item.GET, item.PATCH, item.DELETE]) {
    expect((await handler(req, context)).status).toBe(401);
  }
});

it("serves private media and CRUD responses only to the owner", async () => {
  const credentials = { username: "reader", password: "test-password-123" };
  const owner = await createUser(credentials);
  const login = await signIn(credentials.username, credentials.password);
  const request = (method = "GET", body?: unknown) => new Request("http://localhost/api/inspirations", {
    method, headers: { cookie: `${SESSION_COOKIE}=${login!.token}` }, body: JSON.stringify(body),
  });
  expect((await collection.POST(request("POST", {}))).status).toBe(400);
  const created = await collection.POST(request("POST", { ...input, photos: [await image()] }));
  const { inspiration } = await created.json();
  expect(await (await collection.GET(request())).json()).toEqual({ inspirations: [inspiration] });
  const ctx = { params: Promise.resolve({ id: inspiration.id }) };
  expect(await (await item.GET(request(), ctx)).json()).toEqual({ inspiration });
  const media = (userId: string) => getMedia(request(), { params: Promise.resolve({
    bucket: "inspiration-photos", path: [userId, inspiration.id, `${inspiration.photos[0].id}.webp`],
  }) });
  expect((await media(owner.id)).headers.get("content-type")).toBe("image/webp");
  expect((await media("other")).status).toBe(404);
  expect(await (await item.PATCH(request("PATCH", { photos: [] }), ctx)).json()).toMatchObject({ inspiration: { photos: [] } });
  expect((await media(owner.id)).status).toBe(404);
  expect(await (await item.DELETE(request("DELETE"), ctx)).json()).toEqual({ ok: true });
  expect((await item.GET(request(), ctx)).status).toBe(404);
});
