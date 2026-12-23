import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";

const mocks = vi.hoisted(() => ({
  requireAuthenticatedUser: vi.fn(),
  getAuthenticatedUser: vi.fn(),
  generateIllustration: vi.fn(),
  allowIpRequest: vi.fn(),
}));

vi.mock("@/lib/auth/session", () => ({
  AuthenticationError: class AuthenticationError extends Error {
    readonly status = 401;
  },
  requireAuthenticatedUser: mocks.requireAuthenticatedUser,
  getAuthenticatedUser: mocks.getAuthenticatedUser,
}));
vi.mock("@/lib/image-generator", () => ({
  generateIllustration: mocks.generateIllustration,
}));
vi.mock("@/lib/request-rate-limit", () => ({
  allowIpRequest: mocks.allowIpRequest,
}));

import { POST as generatePOST } from "@/app/api/draft-characters/reference/route";
import { DELETE, POST } from "@/app/api/draft-characters/reference-image/route";
import { GET as mediaGET } from "@/app/api/media/[bucket]/[...path]/route";
import { closeDatabase } from "@/lib/db/sqlite";
import { selectDraftCastReferences } from "@/lib/draft-cast-references";
import { createDraft, getDraft, updateDraft } from "@/lib/drafts/draft-store";
import { readMediaObject } from "@/lib/media/media-store";

const ALICE = "alice";
const BOB = "bob";
const CHARACTER_ID = "char_1";
let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "storybloom-char-ref-"));
  vi.stubEnv("STORYBLOOM_DATA_DIR", root);
  vi.stubEnv("STORYBLOOM_DB_PATH", path.join(root, "test.sqlite"));
  vi.stubEnv("STORYBLOOM_MEDIA_DIR", path.join(root, "media"));
  mocks.requireAuthenticatedUser.mockResolvedValue({ id: ALICE });
  mocks.getAuthenticatedUser.mockResolvedValue({ id: ALICE });
  mocks.generateIllustration.mockReset();
  mocks.allowIpRequest.mockResolvedValue(true);
});

afterEach(async () => {
  closeDatabase();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

function seedDraft(userId = ALICE) {
  const draft = createDraft(userId, { title: "星星", innerTexts: ["月亮"] })!;
  updateDraft(userId, draft.id, {
    characters: [{ id: CHARACTER_ID, name: "小满", role: "child", source: "story" }],
  });
  return draft;
}

async function imageBytes(color: string) {
  return sharp({
    create: { width: 8, height: 8, channels: 3, background: color },
  })
    .png()
    .toBuffer();
}

async function imageDataUri(color: string) {
  return `data:image/png;base64,${(await imageBytes(color)).toString("base64")}`;
}

function generateRequest(draftId: string) {
  return new Request("http://localhost/api/draft-characters/reference", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      draftId,
      characterId: CHARACTER_ID,
      name: "小满",
      role: "child",
      appearance: "短发",
      style: "watercolor",
    }),
  });
}

function uploadRequest(draftId: string, body: Uint8Array, contentType = "image/png") {
  return new Request(
    `http://localhost/api/draft-characters/reference-image?draftId=${draftId}&characterId=${CHARACTER_ID}`,
    { method: "POST", headers: { "Content-Type": contentType }, body },
  );
}

describe("draft character reference image route", () => {
  it("versions generated references so a regenerated image gets a fresh URL", async () => {
    const draft = seedDraft();
    mocks.generateIllustration
      .mockResolvedValueOnce({ imageUrl: await imageDataUri("#ff0000") })
      .mockResolvedValueOnce({ imageUrl: await imageDataUri("#0000ff") });

    const first = (await (await generatePOST(generateRequest(draft.id))).json()).referenceImage;
    const second = (await (await generatePOST(generateRequest(draft.id))).json()).referenceImage;

    expect(first.path).toBe(`${ALICE}/${draft.id}/${CHARACTER_ID}.webp`);
    expect(second.path).toBe(first.path);
    expect(first.version).toMatch(/^[0-9a-f]{12}$/);
    expect(second.version).toMatch(/^[0-9a-f]{12}$/);
    expect(second.version).not.toBe(first.version);
    expect(await readMediaObject("character-references", second.path)).not.toBeNull();
  });

  it("stores an uploaded image in character-references and uses it for illustrations", async () => {
    const draft = seedDraft();
    const response = await POST(uploadRequest(draft.id, await imageBytes("#ff0000")));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.referenceImage).toMatchObject({
      bucket: "character-references",
      source: "uploaded",
    });
    expect(body.referenceImage.path).toMatch(
      new RegExp(`^${ALICE}/${draft.id}/${CHARACTER_ID}-[0-9a-f]{12}\\.webp$`),
    );
    expect(body.characters[0].referenceImage).toEqual(body.referenceImage);
    expect(body.characters[0].familyCharacterId).toBeUndefined();

    const stored = await readMediaObject("character-references", body.referenceImage.path);
    expect(stored?.contentType).toBe("image/webp");
    expect(getDraft(ALICE, draft.id)!.characters[0].referenceImage).toEqual(body.referenceImage);

    const references = selectDraftCastReferences(ALICE, body.characters);
    expect(references.familyCharacters[0]).toMatchObject({
      referenceAssetPath: body.referenceImage.path,
      referenceBucket: "character-references",
    });
  });

  it("replaces the previous file instead of leaving an orphan", async () => {
    const draft = seedDraft();
    const first = (await (await POST(uploadRequest(draft.id, await imageBytes("#ff0000")))).json()).referenceImage;
    const second = (
      await (await POST(uploadRequest(draft.id, await imageBytes("#0000ff")))).json()
    ).referenceImage;

    expect(second.path).not.toBe(first.path);
    expect(getDraft(ALICE, draft.id)!.characters[0].referenceImage).toEqual(second);
    await vi.waitFor(async () => {
      expect(await readMediaObject("character-references", first.path)).toBeNull();
    });
    expect(await readMediaObject("character-references", second.path)).not.toBeNull();
  });

  it("removes the reference image and its file on request", async () => {
    const draft = seedDraft();
    const uploaded = (await (await POST(uploadRequest(draft.id, await imageBytes("#00ff00")))).json()).referenceImage;

    const response = await DELETE(
      new Request(
        `http://localhost/api/draft-characters/reference-image?draftId=${draft.id}&characterId=${CHARACTER_ID}`,
        { method: "DELETE" },
      ),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.characters[0].referenceImage).toBeUndefined();
    expect(getDraft(ALICE, draft.id)!.characters[0].referenceImage).toBeUndefined();
    await vi.waitFor(async () => {
      expect(await readMediaObject("character-references", uploaded.path)).toBeNull();
    });
  });

  it("rejects another user's draft and media paths", async () => {
    const draft = seedDraft();
    const uploaded = (await (await POST(uploadRequest(draft.id, await imageBytes("#ff0000")))).json()).referenceImage;

    mocks.requireAuthenticatedUser.mockResolvedValue({ id: BOB });
    mocks.getAuthenticatedUser.mockResolvedValue({ id: BOB });
    const denied = await POST(uploadRequest(draft.id, await imageBytes("#000000")));
    expect(denied.status).toBe(404);
    expect((await denied.json()).error).toContain("草稿");
    expect(getDraft(ALICE, draft.id)!.characters[0].referenceImage).toEqual(uploaded);

    const mediaRequest = new Request(
      `http://localhost/api/media/character-references/${uploaded.path}`,
    );
    const mediaDenied = await mediaGET(mediaRequest, {
      params: Promise.resolve({
        bucket: "character-references",
        path: uploaded.path.split("/"),
      }),
    });
    expect(mediaDenied.status).toBe(404);

    mocks.getAuthenticatedUser.mockResolvedValue({ id: ALICE });
    const mediaAllowed = await mediaGET(
      new Request(`http://localhost/api/media/character-references/${uploaded.path}`),
      {
        params: Promise.resolve({
          bucket: "character-references",
          path: uploaded.path.split("/"),
        }),
      },
    );
    expect(mediaAllowed.status).toBe(200);
  });

  it("rejects unsupported types, oversized files and unreadable images", async () => {
    const draft = seedDraft();

    const gif = await POST(uploadRequest(draft.id, Buffer.from("GIF89a"), "image/gif"));
    expect(gif.status).toBe(415);
    expect((await gif.json()).error).toContain("JPG、PNG 或 WebP");

    const tooLarge = await POST(uploadRequest(draft.id, Buffer.alloc(8 * 1024 * 1024 + 1)));
    expect(tooLarge.status).toBe(413);
    expect((await tooLarge.json()).error).toContain("8MB");

    const broken = await POST(uploadRequest(draft.id, Buffer.from("not-an-image")));
    expect(broken.status).toBe(400);
    expect((await broken.json()).error).toContain("无法识别");
  });

  it("rejects a character that is not in the draft", async () => {
    const draft = createDraft(ALICE, { title: "星星", innerTexts: ["月亮"] })!;
    const response = await POST(uploadRequest(draft.id, await imageBytes("#ff0000")));
    expect(response.status).toBe(404);
  });
});
