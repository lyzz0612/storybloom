import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveStoryFamilyCast } from "@/lib/story-family-cast";
import type { StoryInput } from "@/types";

const { readMediaObjectMock, inspectIllustrationQualityMock } = vi.hoisted(() => ({
  readMediaObjectMock: vi.fn(),
  inspectIllustrationQualityMock: vi.fn(),
}));

vi.mock("@/lib/storage", () => ({
  getCachedCharacterReferenceDataUri: vi.fn(async () =>
    "data:image/webp;base64,cmVmZXJlbmNl"
  ),
}));

vi.mock("@/lib/media/media-store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/media/media-store")>()),
  readMediaObject: (...args: unknown[]) => readMediaObjectMock(...args),
}));

function familyMediaObject(bytes: string | Uint8Array, contentType: string) {
  const data = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  return { data, contentType, byteSize: data.byteLength };
}

vi.mock("@/lib/illustration-quality", () => ({
  inspectIllustrationQuality: inspectIllustrationQualityMock,
  createDemoIllustrationQualityReport: vi.fn(() => ({
    version: 1 as const,
    status: "demo" as const,
    width: 1024,
    height: 1024,
    format: "svg",
    bytes: 0,
  })),
}));

import {
  generateCpaReferenceImage,
  generateCpaStoryCharacterAnchor,
  generateStoryCharacterAnchor,
  generateReferenceImage,
  generateIllustration,
  getAgnesKeyIndexForPage,
  getImageToImageProviderForPage,
  getProviderForPage,
  parseAgnesApiKeys,
  regeneratePage,
} from "@/lib/image-generator";

const envKeys = [
  "IMAGE_TO_IMAGE_PROVIDER_ORDER",
  "IMAGE_PROVIDER_ORDER",
  "IMAGE_PROVIDER",
  "AGNES_API_KEY",
  "AGNES_IMAGE_REQUEST_DELAY_MS",
  "AGNES_IMAGE_MAX_ATTEMPTS",
  "CPA_API_KEY",
  "CPA_BASE_URL",
  "CPA_IMAGE_MODEL",
  "CPA_IMAGE_REQUEST_DELAY_MS",
  "CPA_IMAGE_MAX_ATTEMPTS",
  "CPA_IMAGE_RETRY_DELAY_MS",
  "CPA_IMAGE_TIMEOUT_MS",
  "OPENAI_API_KEY",
  "OPENAI_BASE_URL",
  "OPENAI_IMAGE_MODEL",
  "OPENAI_IMAGE_SIZE",
  "OPENAI_IMAGE_REQUEST_DELAY_MS",
  "OPENAI_IMAGE_RETRY_DELAY_MS",
  "OPENAI_IMAGE_MAX_ATTEMPTS",
  "OPENAI_IMAGE_TIMEOUT_MS",
  "ORBITIX_API_KEY",
  "ORBITIX_BASE_URL",
  "ORBITIX_IMAGE_MODEL",
  "ORBITIX_IMAGE_SIZE",
  "ORBITIX_IMAGE_REQUEST_DELAY_MS",
  "ORBITIX_IMAGE_RETRY_DELAY_MS",
  "ORBITIX_IMAGE_MAX_ATTEMPTS",
  "ORBITIX_IMAGE_TIMEOUT_MS",
  "DASHSCOPE_API_KEY",
  "HUGGINGFACE_API_TOKEN",
  "HUGGINGFACE_TOKEN",
  "HF_TOKEN",
  "CLOUDFLARE_ACCOUNT_ID",
  "CLOUDFLARE_API_TOKEN",
  "CF_ACCOUNT_ID",
  "CF_API_TOKEN",
  "FAMILY_REFERENCE_DOWNLOAD_MAX_ATTEMPTS",
  "FAMILY_REFERENCE_DOWNLOAD_RETRY_DELAY_MS",
] as const;

const originalEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));

beforeEach(() => {
  readMediaObjectMock.mockReset();
  inspectIllustrationQualityMock.mockReset().mockResolvedValue({
    version: 1 as const,
    status: "passed" as const,
    width: 1024,
    height: 1024,
    format: "png",
    bytes: 2048,
  });
  process.env.AGNES_IMAGE_REQUEST_DELAY_MS = "0";
  process.env.AGNES_IMAGE_MAX_ATTEMPTS = "1";
  process.env.CPA_IMAGE_REQUEST_DELAY_MS = "0";
  process.env.CPA_IMAGE_MAX_ATTEMPTS = "1";
  process.env.CPA_IMAGE_TIMEOUT_MS = "5000";
  process.env.FAMILY_REFERENCE_DOWNLOAD_MAX_ATTEMPTS = "3";
  process.env.FAMILY_REFERENCE_DOWNLOAD_RETRY_DELAY_MS = "1";
  for (const prefix of ["OPENAI", "ORBITIX"]) {
    delete process.env[`${prefix}_API_KEY`];
    delete process.env[`${prefix}_BASE_URL`];
    delete process.env[`${prefix}_IMAGE_MODEL`];
    delete process.env[`${prefix}_IMAGE_SIZE`];
    process.env[`${prefix}_IMAGE_REQUEST_DELAY_MS`] = "0";
    process.env[`${prefix}_IMAGE_RETRY_DELAY_MS`] = "0";
    process.env[`${prefix}_IMAGE_MAX_ATTEMPTS`] = "1";
    process.env[`${prefix}_IMAGE_TIMEOUT_MS`] = "5000";
  }
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  for (const key of envKeys) {
    const original = originalEnv[key];
    if (original === undefined) delete process.env[key];
    else process.env[key] = original;
  }
});

describe("image-to-image provider routing", () => {
  it("parses unique Agnes keys and assigns pages evenly with a stable order", () => {
    expect(parseAgnesApiKeys(" key-one, key-two ,, key-one, key-three ")).toEqual([
      "key-one",
      "key-two",
      "key-three",
    ]);
    expect(
      Array.from({ length: 8 }, (_, index) =>
        getAgnesKeyIndexForPage(index + 1, 2),
      ),
    ).toEqual([0, 1, 0, 1, 0, 1, 0, 1]);
    expect(getAgnesKeyIndexForPage(3, 0)).toBeNull();
  });







  it.each(["pollinations", "cloudflare"] as const)(
    "skips removed provider %s in weights, preferred providers, and explicit fallbacks",
    async (retired) => {
      process.env.OPENAI_API_KEY = "openai-test";
      process.env.CLOUDFLARE_ACCOUNT_ID = "old-account";
      process.env.CLOUDFLARE_API_TOKEN = "old-token";
      process.env.IMAGE_PROVIDER_ORDER = `${retired}:6,openai:1`;
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ data: [{ b64_json: "bmV3" }] }), {
          status: 200, headers: { "Content-Type": "application/json" },
        }),
      );
      vi.stubGlobal("fetch", fetchMock);
      expect(getProviderForPage(1)).toBe("openai");
      expect(getProviderForPage(8)).toBe("openai");
      const result = await generateIllustration("A child reads", 1, {
        preferredProvider: retired,
        fallbackProviders: [retired, "openai"],
      });
      expect(result.provider).toBe("openai");
      expect(fetchMock).toHaveBeenCalledOnce();
      expect(fetchMock.mock.calls[0][0]).toBe("https://api.openai.com/v1/images/generations");
    },
  );

  it.each([
    ["openai", "https://api.openai.com/v1"],
  ] as const)("generates images through %s with independent configuration", async (provider, baseUrl) => {
    const prefix = provider.toUpperCase();
    process.env.OPENAI_API_KEY = "openai-test";
    process.env.ORBITIX_API_KEY = "orbitix-test";
    process.env[`${prefix}_IMAGE_MODEL`] = "gpt-image-2";
    process.env[`${prefix}_IMAGE_SIZE`] = "1536x1024";
    process.env.IMAGE_PROVIDER_ORDER = `${provider}:1`;
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ data: [{ b64_json: "Z2VuZXJhdGVk" }] }), {
        status: 200, headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const result = await generateIllustration("A small red paper boat", 7);
    expect(result.imageUrl).toBe("data:image/png;base64,Z2VuZXJhdGVk");
    expect(result.provider).toBe(provider);
    expect(result.attempts[0]).toMatchObject({ provider, model: "gpt-image-2", status: "success" });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${baseUrl}/images/generations`);
    expect(init.headers).toMatchObject({
      Authorization: `Bearer ${provider}-test`, "Content-Type": "application/json",
    });
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({
      model: "gpt-image-2", size: "1536x1024", n: 1, output_format: "png",
      prompt: expect.stringContaining("A small red paper boat"),
    });
    expect(body).not.toHaveProperty("response_format");
    expect(body).not.toHaveProperty("images");
  });

  it.each(["openai"] as const)(
    "sends uploaded references to %s edits and normalizes its base URL",
    async (provider) => {
      const prefix = provider.toUpperCase();
      process.env[`${prefix}_API_KEY`] = `${provider}-test`;
      process.env[`${prefix}_BASE_URL`] = ` https://${provider}.example/v1/// `;
      process.env[`${prefix}_IMAGE_SIZE`] = "1024x1536";
      process.env.IMAGE_TO_IMAGE_PROVIDER_ORDER = `${provider}:2`;
      expect(getImageToImageProviderForPage(1)).toBe(provider);
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ data: [{ b64_json: "ZWRpdGVk" }] }), {
          status: 200, headers: { "Content-Type": "application/json" },
        }),
      );
      vi.stubGlobal("fetch", fetchMock);
      const result = await generateIllustration("A child reads under a tree", 2, {
        customCharacterReferenceToken: "b".repeat(43),
      });
      expect(result.provider).toBe(provider);
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(`https://${provider}.example/v1/images/edits`);
      expect(init.headers).toMatchObject({ Authorization: `Bearer ${provider}-test` });
      if (provider === "openai") {
        const body = JSON.parse(String(init.body));
        expect(init.headers).toMatchObject({ "Content-Type": "application/json" });
        expect(body).toMatchObject({
          model: "gpt-image-2.5-flare", size: "1024x1536", output_format: "png",
          images: [{ image_url: "data:image/webp;base64,cmVmZXJlbmNl" }],
          prompt: expect.stringContaining("Image 1: MAIN CHARACTER"),
        });
        expect(body).not.toHaveProperty("response_format");
      } else {
        expect(init.headers).not.toHaveProperty("Content-Type");
        expect(init.body).toBeInstanceOf(FormData);
        const form = init.body as FormData;
        expect(form.get("model")).toBe("gpt-image-2.5-flare");
        expect(form.get("size")).toBe("1024x1536");
        expect(form.get("output_format")).toBe("png");
        expect(form.has("response_format")).toBe(false);
        expect(form.getAll("image[]")).toHaveLength(1);
        expect((form.get("image[]") as Blob).type).toBe("image/webp");
        expect(await (form.get("image[]") as Blob).text()).toBe("reference");
        expect(String(form.get("prompt"))).toContain("Image 1: MAIN CHARACTER");
      }
    },
  );




  it.each([
    ["openai", "gpt-image-2.5-flare"],
  ] as const)(
    "returns promptly instead of sleeping through a long cooldown for %s / %s",
    async (provider, model) => {
      vi.useFakeTimers();
      const startedAt = Date.now();
      const prefix = provider.toUpperCase();
      process.env[`${prefix}_API_KEY`] = `${provider}-test`;
      process.env[`${prefix}_IMAGE_MODEL`] = model;
      process.env[`${prefix}_IMAGE_MAX_ATTEMPTS`] = "2";
      process.env.CPA_BASE_URL = "https://relay.example/v1";
      process.env.IMAGE_TO_IMAGE_PROVIDER_ORDER = `${provider}:1`;
      const fetchMock = vi.fn().mockImplementation(async () =>
        new Response(JSON.stringify({ error: { message: "auth_unavailable" } }), {
          status: 503,
          headers: { "Content-Type": "application/json", "Retry-After": "1787" },
        }),
      );
      vi.stubGlobal("fetch", fetchMock);
      const rejected = expect(generateIllustration("A teddy bear reads", 1, {
        customCharacterReferenceToken: "b".repeat(43),
      })).rejects.toMatchObject({ errorClass: "upstream_5xx" });

      await vi.runAllTimersAsync();
      await rejected;

      expect(fetchMock).toHaveBeenCalledOnce();
      expect(Date.now() - startedAt).toBeLessThan(30_000);
    },
  );


  it.each(["gemini-3.1-flash-image", "gpt-image-2.5-flare"])(
    "still honors short CPA retry waits for %s",
    async (model) => {
      vi.useFakeTimers();
      process.env.CPA_API_KEY = "cpa-test";
      process.env.CPA_BASE_URL = "https://relay.example/v1";
      process.env.CPA_IMAGE_MODEL = model;
      process.env.CPA_IMAGE_MAX_ATTEMPTS = "2";
      const requestTimes: number[] = [];
      const fetchMock = vi.fn().mockImplementation(async () => {
        requestTimes.push(Date.now());
        return requestTimes.length === 1
          ? new Response("{}", { status: 503, headers: { "Retry-After": "1" } })
          : new Response(JSON.stringify({ data: [{ b64_json: "c2FmZQ==" }] }), {
              status: 200, headers: { "Content-Type": "application/json" },
            });
      });
      vi.stubGlobal("fetch", fetchMock);
      const generation = generateCpaReferenceImage({
        prompt: "A teddy bear reads",
        referenceImages: ["data:image/png;base64,c2FmZQ=="],
      });

      await vi.runAllTimersAsync();

      expect(await generation).toBe("data:image/png;base64,c2FmZQ==");
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(requestTimes[1] - requestTimes[0]).toBe(1000);
    },
  );





  it("uses the Images edits API for gpt-image models with ordered references", async () => {
    process.env.CPA_API_KEY = "cpa-test";
    process.env.CPA_BASE_URL = "https://relay.example/v1";
    process.env.CPA_IMAGE_MODEL = "gpt-image-1.5";
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ data: [{ b64_json: "Z3B0LWltYWdl" }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const image = await generateCpaReferenceImage({
      prompt: "Keep both reference identities in a warm family scene.",
      referenceImages: [
        "data:image/png;base64,Zmlyc3Q=",
        "data:image/webp;base64,c2Vjb25k",
      ],
    });

    expect(image).toBe("data:image/png;base64,Z3B0LWltYWdl");
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://relay.example/v1/images/edits");
    expect(init.headers).not.toMatchObject({ "Content-Type": expect.anything() });
    expect(init.body).toBeInstanceOf(FormData);
    const form = init.body as FormData;
    expect(form.get("model")).toBe("gpt-image-1.5");
    expect(form.get("size")).toBe("1024x1024");
    expect(form.get("response_format")).toBe("b64_json");
    expect(form.getAll("image[]")).toHaveLength(2);
    expect((form.getAll("image[]")[0] as Blob).type).toBe("image/png");
    expect((form.getAll("image[]")[1] as Blob).type).toBe("image/webp");
    expect(String(form.get("prompt"))).toContain("Image 1: REFERENCE IMAGE 1");
    expect(String(form.get("prompt"))).toContain("Image 2: REFERENCE IMAGE 2");
  });




  it.each(["openai"] as const)("sends automatically matched parents' actual reference bytes to %s", async (provider) => {
    process.env[`${provider.toUpperCase()}_API_KEY`] = "test-image-key";
    process.env.IMAGE_TO_IMAGE_PROVIDER_ORDER = `${provider}:1`;
    const prefix = `automatic-family-${provider}`;
    readMediaObjectMock.mockImplementation(
      async (_bucket: string, assetPath: string) => familyMediaObject(assetPath, "image/webp"),
    );
    const fetchMock = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ data: [{ b64_json: "ZmFtaWx5" }] }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    ));
    vi.stubGlobal("fetch", fetchMock);
    const storyInput: StoryInput = {
      childName: "童童", protagonistFamilyCharacterId: "child", ageGroup: "4-5", theme: "family", style: "fairytale", language: "zh-en",
      familyCharacters: [
        { id: "child", name: "童童", relation: "孩子", appearance: "短发孩子", isProtagonist: true, sourceReferenceAssetPath: `${prefix}/child/source.webp` },
        { id: "dad", name: "童童爸", relation: "爸爸", appearance: "戴眼镜的成年人", sourceReferenceAssetPath: `${prefix}/dad/source.webp` },
        { id: "mom", name: "童童妈", relation: "妈妈", appearance: "长发成年妈妈", canonicalReferenceAssetPath: `${prefix}/mom/canonical.webp` },
        { id: "grandma", name: "奶奶", relation: "奶奶", appearance: "白发奶奶", sourceReferenceAssetPath: `${prefix}/grandma/source.webp` },
      ],
    };
    const page = { zhText: "我和爸妈一起做早餐。", enText: "I make breakfast with my parents.", illustrationPrompt: "童童帮爸爸准备早餐，妈妈把盘子摆在桌上。", castIds: ["child"] };
    const castIds = resolveStoryFamilyCast(storyInput, page);
    expect(castIds).toEqual(["child", "dad", "mom"]);
    const scene = "Dad holds the bowl while Mom pours milk.";
    await generateIllustration(scene + " kitchen detail".repeat(620), 25, {
      pageNumber: 1, style: "fairytale", preferredProvider: provider, fallbackProviders: [provider],
      familyCharacters: storyInput.familyCharacters, castIds, referenceCacheKey: prefix,
      wardrobe: [
        { characterId: "child", outfit: "blue striped tee and tan trousers", footwear: "red sneakers" },
        { characterId: "dad", outfit: "ochre shirt and jeans" },
        { characterId: "mom", outfit: "lavender top and black leggings", outerLayer: "violet jacket" },
      ],
    });
    expect(fetchMock.mock.calls[0][0]).toContain("/images/edits");
    const request = fetchMock.mock.calls[0][1] as RequestInit;
    let referenceContents: string[];
    let prompt: string;
    if (provider === "openai") {
      const body = JSON.parse(String(request.body));
      referenceContents = body.images.map(({ image_url }: { image_url: string }) =>
        Buffer.from(image_url.split(",")[1], "base64").toString(),
      );
      prompt = body.prompt;
    } else {
      const form = request.body as FormData;
      referenceContents = await Promise.all(form.getAll("image[]").map((blob) => (blob as Blob).text()));
      prompt = String(form.get("prompt"));
    }
    expect(referenceContents).toEqual([
      `${prefix}/child/source.webp`, `${prefix}/dad/source.webp`, `${prefix}/mom/canonical.webp`,
    ]);
    expect(readMediaObjectMock.mock.calls.map(([, assetPath]) => assetPath)).toEqual([
      `${prefix}/child/source.webp`, `${prefix}/dad/source.webp`, `${prefix}/mom/canonical.webp`,
    ]);
    expect(prompt.length).toBeLessThanOrEqual(6000);
    expect(prompt).toContain(scene);
    expect(prompt).toContain("童童 (孩子): blue striped tee and tan trousers, red sneakers");
    expect(prompt).toContain("童童妈 (妈妈): lavender top and black leggings, violet jacket");
    expect(prompt).toContain("Image 2: CHARACTER dad (童童爸)");
    expect(prompt).toContain("CHARACTER mom (童童妈)");
    expect(prompt).not.toContain("奶奶");
  });


  it("creates one neutral full-body story outfit anchor from face and cartoon references", async () => {
    process.env.CPA_API_KEY = "cpa-test";
    process.env.CPA_BASE_URL = "https://relay.example/v1";
    readMediaObjectMock
      .mockResolvedValueOnce(familyMediaObject("source", "image/webp"))
      .mockResolvedValueOnce(familyMediaObject("canonical", "image/png"));
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                images: [
                  { image_url: { url: "data:image/png;base64,YW5jaG9y" } },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const image = await generateCpaStoryCharacterAnchor({
      character: {
        id: "child",
        name: "童童",
        relation: "孩子",
        appearance: "五岁短发孩子",
        sourceReferenceAssetPath: "user/child/source.webp",
        canonicalReferenceAssetPath: "user/child/canonical.png",
        referenceAssetPath: "user/child/canonical.png",
      },
      visualBible: {
        version: 1,
        seriesStyleLock: "fixed clay style",
        paletteLock: "fixed warm palette",
        continuityPolicy: "never drift",
        characters: [
          {
            id: "child",
            name: "童童",
            identityLock: "same exact child face",
            outfitLock: "powder-blue pajamas with cream piping",
            referenceGuidance: "real photo controls face",
          },
        ],
      },
    });

    expect(image).toBe("data:image/png;base64,YW5jaG9y");
    const body = JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body));
    expect(body.messages[0].content[0].text).toContain(
      "Create one fixed full-body character anchor",
    );
    expect(body.messages[0].content[0].text).toContain(
      "powder-blue pajamas with cream piping",
    );
    expect(body.messages[0].content[0].text).toContain(
      "Neutral warm studio background",
    );
    expect(body.messages[0].content.filter((item: { type: string }) => item.type === "image_url")).toHaveLength(2);
  });





  it.each(["openai"] as const)(
    "creates family story anchors through configured %s without CPA credentials",
    async (provider) => {
      delete process.env.CPA_API_KEY;
      delete process.env.CPA_BASE_URL;
      process.env[`${provider.toUpperCase()}_API_KEY`] = `${provider}-test`;
      process.env.IMAGE_TO_IMAGE_PROVIDER_ORDER = `${provider}:1`;
      readMediaObjectMock.mockResolvedValue(familyMediaObject("family-photo", "image/png"));
      const fetchMock = vi.fn().mockResolvedValue(new Response(
        JSON.stringify({ data: [{ b64_json: "YW5jaG9y" }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ));
      vi.stubGlobal("fetch", fetchMock);
      const image = await generateStoryCharacterAnchor({
        character: {
          id: "anchor-child", name: "童童", relation: "孩子", appearance: "短发孩子",
          sourceReferenceAssetPath: "user/anchor-child/source.png",
        },
        visualBible: {
          version: 1, seriesStyleLock: "clay", paletteLock: "warm", continuityPolicy: "fixed identity",
          characters: [{ id: "anchor-child", name: "童童", identityLock: "same face",
            outfitLock: "powder-blue pajamas", referenceGuidance: "real photo controls the face" }],
        },
      });
      expect(image).toBe("data:image/png;base64,YW5jaG9y");
      expect(fetchMock).toHaveBeenCalledOnce();
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(provider === "agnes"
        ? "https://apihub.agnes-ai.com/v1/images/generations"
        : `https://${provider === "openai" ? "api.openai.com" : "new.orbitix.site"}/v1/images/edits`);
      const prompt = init.body instanceof FormData
        ? String(init.body.get("prompt")) : JSON.parse(String(init.body)).prompt;
      expect(prompt).toContain("powder-blue pajamas");
      expect(prompt).toContain("REAL PHOTO");
    },
  );


  it("does not send family photos to CPA when the configured providers have no key", async () => {
    process.env.IMAGE_TO_IMAGE_PROVIDER_ORDER = "openai:4,orbitix:4";
    process.env.CPA_API_KEY = "cpa-test";
    process.env.CPA_BASE_URL = "https://unused-cpa.example/v1";
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(generateIllustration("A child reads", 1, {
      familyCharacters: [{ id: "child", name: "童童", relation: "孩子", appearance: "短发",
        sourceReferenceAssetPath: "user/child/source.png" }], castIds: ["child"],
    })).rejects.toMatchObject({ errorClass: "configuration" });
    expect(fetchMock).not.toHaveBeenCalled();
  });



});
