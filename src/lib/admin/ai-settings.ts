import "server-only";

import { getDatabase, nowIso } from "@/lib/db/sqlite";
import { JsonChatError, probeJsonCapabilities, type JsonCapabilities } from "@/lib/ai/json-chat";
import {
  SettingsError,
  decryptSecret,
  encryptSecret,
  isMasterKeyConfigured,
  overlayEnv,
} from "@/lib/admin/app-settings";

/**
 * Admin-facing AI connections. Each capability is described by exactly four
 * fields — base URL, API key, model and wire format — so the console never asks
 * the operator to think in terms of a specific vendor.
 *
 * Stored values are translated to the legacy provider env vars that the
 * generation modules already read, which keeps every existing provider
 * implementation (and its tests) untouched.
 */

export type AiCapability = "text" | "image" | "speech";

export type AiFormat =
  | "openai-chat"
  | "openai-images"
  | "dashscope-image"
  | "hf-inference"
  | "gemini-tts";

export type AiConnectionValues = {
  baseUrl: string;
  apiKey: string;
  model: string;
  /** Explicit output budget from the console; absent means "use per-feature default". */
  maxTokens?: number;
};

type CapabilityDefinition = {
  id: AiCapability;
  label: string;
  hint: string;
  prefix: string;
  formats: readonly AiFormat[];
  defaultFormat: AiFormat;
  defaultModel: string;
  envFallback: () => AiConnectionValues & { format: AiFormat };
  apply: (values: (AiConnectionValues & { format: AiFormat }) | null) => void;
};

const DEFAULT_TEXT_MODEL = "gemini-3-flash";
const DEFAULT_AGNES_TEXT_MODEL = "agnes-2.5-flash";
const DEFAULT_BAILIAN_TEXT_MODEL = "qwen3.6-flash";
const DEFAULT_IMAGE_MODEL = "gpt-image-2.5-flare";
const DEFAULT_DASHSCOPE_MODEL = "qwen-image-2.0-pro";
const DEFAULT_HUGGINGFACE_MODEL = "black-forest-labs/FLUX.1-schnell";
const DEFAULT_SPEECH_MODEL = "gemini-2.5-flash-preview-tts";
const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1";
const DEFAULT_AGNES_BASE_URL = "https://apihub.agnes-ai.com/v1";
const DEFAULT_BAILIAN_BASE_URL =
  "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1";
const DEFAULT_DASHSCOPE_BASE_URL = "https://dashscope.aliyuncs.com";
const DEFAULT_HUGGINGFACE_BASE_URL = "https://router.huggingface.co/hf-inference";
const DEFAULT_GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";
const DASHSCOPE_PATH = "/api/v1/services/aigc/multimodal-generation/generation";
const MAX_VALUE_LENGTH = 2048;

function firstKey(value: string | undefined) {
  return value?.split(",")[0]?.trim() || "";
}

function trimUrl(value: string | undefined) {
  return (value || "").trim().replace(/\/+$/, "");
}

function dashscopeEndpoint(baseUrl: string) {
  if (!baseUrl) return null;
  if (baseUrl.endsWith("/generation")) return baseUrl;
  return `${baseUrl.replace(/\/+$/, "")}${DASHSCOPE_PATH}`;
}

function huggingfaceEndpoint(baseUrl: string) {
  if (!baseUrl) return null;
  return baseUrl.replace(/\/+$/, "").endsWith("/models")
    ? baseUrl.replace(/\/+$/, "")
    : `${baseUrl.replace(/\/+$/, "")}/models`;
}

/* ── env fallbacks, so existing deployments keep working unchanged ───────── */

function textEnvFallback(): AiConnectionValues & { format: AiFormat } {
  const provider = (process.env.STORY_TEXT_PROVIDER || process.env.TEXT_MODEL_PROVIDER || "cpa").trim().toLowerCase();
  if (provider === "mock") return { baseUrl: "", apiKey: "", model: "", format: "openai-chat" };
  if (provider === "agnes") {
    return {
      baseUrl: DEFAULT_AGNES_BASE_URL,
      apiKey: firstKey(process.env.AGNES_API_KEY),
      model: process.env.STORY_TEXT_MODEL?.trim() || DEFAULT_AGNES_TEXT_MODEL,
      format: "openai-chat",
    };
  }
  if (provider === "bailian") {
    return {
      baseUrl:
        trimUrl(process.env.BAILIAN_TEXT_BASE_URL) || DEFAULT_BAILIAN_BASE_URL,
      apiKey:
        process.env.BAILIAN_TOKEN_KEY?.trim() || process.env.DASHSCOPE_TOKEN_KEY?.trim() || firstKey(process.env.DASHSCOPE_API_KEY),
      model: process.env.STORY_TEXT_MODEL?.trim() || DEFAULT_BAILIAN_TEXT_MODEL,
      format: "openai-chat",
    };
  }
  return {
    baseUrl: trimUrl(process.env.CPA_BASE_URL),
    apiKey: process.env.CPA_API_KEY?.trim() || "",
    model: process.env.STORY_TEXT_MODEL?.trim() || DEFAULT_TEXT_MODEL,
    format: "openai-chat",
  };
}

type ImageFallback = AiConnectionValues & { format: AiFormat };

function imageProviderFallback(provider: string): ImageFallback | null {
  switch (provider) {
    case "openai":
      return {
        baseUrl: trimUrl(process.env.OPENAI_BASE_URL) || DEFAULT_OPENAI_BASE_URL,
        apiKey: process.env.OPENAI_API_KEY?.trim() || "",
        model: process.env.OPENAI_IMAGE_MODEL?.trim() || DEFAULT_IMAGE_MODEL,
        format: "openai-images",
      };
    case "orbitix":
      return {
        baseUrl: trimUrl(process.env.ORBITIX_BASE_URL) || "https://new.orbitix.site/v1",
        apiKey: process.env.ORBITIX_API_KEY?.trim() || "",
        model: process.env.ORBITIX_IMAGE_MODEL?.trim() || DEFAULT_IMAGE_MODEL,
        format: "openai-images",
      };
    case "agnes":
      return {
        baseUrl: trimUrl(process.env.AGNES_BASE_URL) || DEFAULT_AGNES_BASE_URL,
        apiKey: firstKey(process.env.AGNES_API_KEY),
        model: process.env.AGNES_IMAGE_MODEL?.trim() || "agnes-image-2.1-flash",
        format: "openai-images",
      };
    case "cpa":
      return {
        baseUrl: trimUrl(process.env.CPA_BASE_URL),
        apiKey: process.env.CPA_API_KEY?.trim() || "",
        model: process.env.CPA_IMAGE_MODEL?.trim() || "gemini-3.1-flash-image",
        format: "openai-images",
      };
    case "dashscope":
      return {
        baseUrl: DEFAULT_DASHSCOPE_BASE_URL,
        apiKey:
          process.env.DASHSCOPE_API_KEY?.trim() ||
          process.env.BAILIAN_TOKEN_KEY?.trim() ||
          "",
        model: process.env.DASHSCOPE_IMAGE_MODEL?.trim() || DEFAULT_DASHSCOPE_MODEL,
        format: "dashscope-image",
      };
    case "huggingface":
      return {
        baseUrl: DEFAULT_HUGGINGFACE_BASE_URL,
        apiKey: process.env.HUGGINGFACE_API_TOKEN?.trim() || "",
        model:
          process.env.HUGGINGFACE_IMAGE_MODEL?.trim() || DEFAULT_HUGGINGFACE_MODEL,
        format: "hf-inference",
      };
    default:
      return null;
  }
}

function imageEnvFallback(): ImageFallback {
  const order = (
    process.env.IMAGE_PROVIDER_ORDER ||
    "agnes:2,openai:2,orbitix:2,dashscope:2,huggingface:2"
  )
    .split(/[,\s]+/)
    .map((item) => item.split(/[:=]/)[0]?.trim().toLowerCase())
    .filter(Boolean);
  for (const provider of order) {
    const connection = imageProviderFallback(provider);
    if (connection && (connection.apiKey || connection.baseUrl)) return connection;
  }
  return {
    baseUrl: "",
    apiKey: "",
    model: DEFAULT_IMAGE_MODEL,
    format: "openai-images",
  };
}

function speechEnvFallback(): AiConnectionValues & { format: AiFormat } {
  return {
    baseUrl: trimUrl(process.env.GEMINI_TTS_BASE_URL) || DEFAULT_GEMINI_BASE_URL,
    apiKey: firstKey(process.env.GEMINI_API_KEY),
    model: process.env.GEMINI_TTS_MODEL?.trim() || DEFAULT_SPEECH_MODEL,
    format: "gemini-tts",
  };
}

/* ── capability definitions ──────────────────────────────────────────────── */

const CAPABILITIES: readonly CapabilityDefinition[] = [
  {
    id: "text",
    label: "文本生成",
    hint: "写故事、生成分镜与识别照片。保存前会向兼容 /chat/completions 的服务发送测试请求，可能产生少量费用。",
    prefix: "AI_TEXT",
    formats: ["openai-chat"],
    defaultFormat: "openai-chat",
    defaultModel: DEFAULT_TEXT_MODEL,
    envFallback: textEnvFallback,
    apply: (values) => {
      overlayEnv("STORY_TEXT_PROVIDER", values ? "cpa" : null);
      overlayEnv("CPA_BASE_URL", values?.baseUrl || null);
      overlayEnv("CPA_API_KEY", values?.apiKey || null);
      overlayEnv("STORY_TEXT_MODEL", values?.model || null);
      overlayEnv("STORY_TEXT_MAX_TOKENS", values?.maxTokens ? String(values.maxTokens) : null);
    },
  },
  {
    id: "image",
    label: "插画生成",
    hint: "生成绘本插图。参考图改图需要使用 OpenAI 兼容格式。",
    prefix: "AI_IMAGE",
    formats: ["openai-images", "dashscope-image", "hf-inference"],
    defaultFormat: "openai-images",
    defaultModel: DEFAULT_IMAGE_MODEL,
    envFallback: imageEnvFallback,
    apply: (values) => {
      // Restore every key this capability may own before applying the new one.
      overlayEnv("IMAGE_PROVIDER_ORDER", null);
      overlayEnv("IMAGE_TO_IMAGE_PROVIDER_ORDER", null);
      overlayEnv("OPENAI_BASE_URL", null);
      overlayEnv("OPENAI_API_KEY", null);
      overlayEnv("OPENAI_IMAGE_MODEL", null);
      overlayEnv("DASHSCOPE_API_KEY", null);
      overlayEnv("DASHSCOPE_IMAGE_MODEL", null);
      overlayEnv("DASHSCOPE_IMAGE_ENDPOINT", null);
      overlayEnv("HUGGINGFACE_API_TOKEN", null);
      overlayEnv("HUGGINGFACE_IMAGE_MODEL", null);
      overlayEnv("HUGGINGFACE_IMAGE_ENDPOINT", null);
      if (!values) return;
      if (values.format === "dashscope-image") {
        overlayEnv("DASHSCOPE_API_KEY", values.apiKey || null);
        overlayEnv("DASHSCOPE_IMAGE_MODEL", values.model || null);
        overlayEnv("DASHSCOPE_IMAGE_ENDPOINT", dashscopeEndpoint(values.baseUrl));
        overlayEnv("IMAGE_PROVIDER_ORDER", "dashscope:1");
        return;
      }
      if (values.format === "hf-inference") {
        overlayEnv("HUGGINGFACE_API_TOKEN", values.apiKey || null);
        overlayEnv("HUGGINGFACE_IMAGE_MODEL", values.model || null);
        overlayEnv("HUGGINGFACE_IMAGE_ENDPOINT", huggingfaceEndpoint(values.baseUrl));
        overlayEnv("IMAGE_PROVIDER_ORDER", "huggingface:1");
        return;
      }
      overlayEnv("OPENAI_BASE_URL", values.baseUrl || DEFAULT_OPENAI_BASE_URL);
      overlayEnv("OPENAI_API_KEY", values.apiKey || null);
      overlayEnv("OPENAI_IMAGE_MODEL", values.model || null);
      overlayEnv("IMAGE_PROVIDER_ORDER", "openai:1");
      overlayEnv("IMAGE_TO_IMAGE_PROVIDER_ORDER", "openai:1");
    },
  },
  {
    id: "speech",
    label: "朗读配音",
    hint: "把绘本文字读出来。支持 Gemini 兼容的朗读接口。",
    prefix: "AI_SPEECH",
    formats: ["gemini-tts"],
    defaultFormat: "gemini-tts",
    defaultModel: DEFAULT_SPEECH_MODEL,
    envFallback: speechEnvFallback,
    apply: (values) => {
      overlayEnv("GEMINI_API_KEY", values?.apiKey || null);
      overlayEnv("GEMINI_TTS_MODEL", values?.model || null);
      overlayEnv("GEMINI_TTS_BASE_URL", values?.baseUrl || null);
    },
  },
];

const DEFINITIONS = new Map(CAPABILITIES.map((item) => [item.id, item]));

/* ── storage ─────────────────────────────────────────────────────────────── */

type SettingRow = { key: string; value: string; is_secret: number; updated_at: string };

export type AiConnectionView = {
  capability: AiCapability;
  label: string;
  hint: string;
  formats: AiFormat[];
  format: AiFormat;
  baseUrl: string;
  apiKey: string;
  model: string;
  maxTokens?: number;
  source: "admin" | "env" | "unset";
  decryptFailed?: boolean;
  capabilities?: JsonCapabilities;
  updatedAt?: string;
};

const TEXT_CAPABILITIES = "AI_TEXT_JSON_CAPABILITIES";

function readCapabilities(row?: SettingRow): JsonCapabilities | undefined {
  if (!row) return;
  try {
    const { structured, jsonMode, checkedAt } = JSON.parse(row.value);
    if (typeof structured === "boolean" && typeof jsonMode === "boolean" &&
        typeof checkedAt === "string" && Number.isFinite(Date.parse(checkedAt))) {
      return { structured, jsonMode, checkedAt };
    }
  } catch {
    // An unreadable probe record is not evidence of format support.
  }
}

function readRows() {
  return getDatabase().prepare("SELECT * FROM app_settings").all() as SettingRow[];
}

function readStored(def: CapabilityDefinition, rows: Map<string, SettingRow>) {
  const base = rows.get(`${def.prefix}_BASE_URL`);
  const key = rows.get(`${def.prefix}_API_KEY`);
  const model = rows.get(`${def.prefix}_MODEL`);
  const format = rows.get(`${def.prefix}_FORMAT`);
  const limit = rows.get(`${def.prefix}_MAX_TOKENS`);
  if (!base && !key && !model && !format) return null;
  let decrypted: string | null = "";
  if (key) {
    decrypted = key.is_secret ? decryptSecret(key.value) : key.value;
  }
  const storedFormat = format?.value as AiFormat | undefined;
  return {
    baseUrl: base?.value || "",
    apiKey: decrypted ?? "",
    decryptFailed: key ? decrypted === null : false,
    model: model?.value || def.defaultModel,
    maxTokens: limit ? Number.parseInt(limit.value, 10) || undefined : undefined,
    format:
      storedFormat && def.formats.includes(storedFormat)
        ? storedFormat
        : def.defaultFormat,
    updatedAt: base?.updated_at || model?.updated_at || format?.updated_at || key?.updated_at,
  };
}

export function listAiConnections(): AiConnectionView[] {
  const rows = new Map(readRows().map((row) => [row.key, row]));
  return CAPABILITIES.map((def) => {
    const stored = readStored(def, rows);
    if (stored) {
      return {
        capability: def.id,
        label: def.label,
        hint: def.hint,
        formats: [...def.formats],
        format: stored.format,
        baseUrl: stored.baseUrl,
        apiKey: stored.decryptFailed ? "" : stored.apiKey,
        model: stored.model,
        maxTokens: stored.maxTokens,
        source: "admin" as const,
        decryptFailed: stored.decryptFailed,
        capabilities: def.id === "text" && !stored.decryptFailed ? readCapabilities(rows.get(TEXT_CAPABILITIES)) : undefined,
        updatedAt: stored.updatedAt,
      };
    }
    const env = def.envFallback();
    const configured = Boolean(env.apiKey || env.baseUrl);
    return {
      capability: def.id,
      label: def.label,
      hint: def.hint,
      formats: [...def.formats],
      format: env.format,
      baseUrl: env.baseUrl,
      apiKey: env.apiKey,
      model: env.model,
      maxTokens: def.id === "text" ? envTokenLimit() : undefined,
      source: configured ? ("env" as const) : ("unset" as const),
    };
  });
}

export type AiConnectionInput = {
  capability?: unknown;
  baseUrl?: unknown;
  apiKey?: unknown;
  model?: unknown;
  maxTokens?: unknown;
  format?: unknown;
  reset?: unknown;
};

function asText(value: unknown, label: string) {
  const text = typeof value === "string" ? value.trim() : "";
  if (text.length > MAX_VALUE_LENGTH) throw new SettingsError(`${label} 过长。`);
  return text;
}

const MAX_TOKEN_FLOOR = 64;
const MAX_TOKEN_CEILING = 1_000_000;

function asTokenLimit(value: unknown) {
  const raw = typeof value === "string" ? value.trim() : value;
  if (raw === undefined || raw === null || raw === "") return undefined;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < MAX_TOKEN_FLOOR || parsed > MAX_TOKEN_CEILING) {
    throw new SettingsError(`输出上限需为 ${MAX_TOKEN_FLOOR} 至 ${MAX_TOKEN_CEILING} 之间的整数。`);
  }
  return parsed;
}

function envTokenLimit() {
  const parsed = Number.parseInt(process.env.STORY_TEXT_MAX_TOKENS || "", 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

let applied = false;

/** Applies stored AI connections onto the legacy provider env vars. */
export function applyAiConnections(force = false) {
  if (applied && !force) return;
  applied = true;
  const rows = new Map(readRows().map((row) => [row.key, row]));
  for (const def of CAPABILITIES) {
    const stored = readStored(def, rows);
    if (!stored) {
      def.apply(null);
      continue;
    }
    def.apply({
      baseUrl: stored.baseUrl,
      apiKey: stored.apiKey,
      model: stored.model,
      format: stored.format,
      maxTokens: stored.maxTokens,
    });
  }
}

function prepareConnection(input: AiConnectionInput) {
  const capability = String(input.capability || "") as AiCapability;
  const def = DEFINITIONS.get(capability);
  if (!def) throw new SettingsError("未知的配置项。");

  const format = String(input.format || def.defaultFormat) as AiFormat;
  if (!def.formats.includes(format)) {
    throw new SettingsError("这个接口格式不适用于当前能力。");
  }
  const baseUrl = asText(input.baseUrl, "接口地址");
  const apiKey = asText(input.apiKey, "API key");
  const model = asText(input.model, "模型名") || def.defaultModel;
  const maxTokens = def.id === "text" ? asTokenLimit(input.maxTokens) : undefined;
  if (baseUrl && !/^https?:\/\//i.test(baseUrl)) {
    throw new SettingsError("接口地址需要以 http:// 或 https:// 开头。");
  }
  return { def, format, baseUrl, apiKey, model, maxTokens };
}

function storeConnection(
  { def, format, baseUrl, apiKey, model, maxTokens }: ReturnType<typeof prepareConnection>,
  capabilities?: JsonCapabilities,
): AiConnectionView[] {

  const db = getDatabase();
  const now = nowIso();
  const upsert = db.prepare(
    `INSERT INTO app_settings (key, value, is_secret, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, is_secret = excluded.is_secret, updated_at = excluded.updated_at`,
  );
  const remove = db.prepare("DELETE FROM app_settings WHERE key = ?");

  const entries: Array<[string, string, boolean]> = [
    [`${def.prefix}_BASE_URL`, baseUrl, false],
    [`${def.prefix}_MODEL`, model, false],
    [`${def.prefix}_FORMAT`, format, false],
  ];
  if (apiKey) entries.push([`${def.prefix}_API_KEY`, encryptSecret(apiKey), true]);
  if (maxTokens) entries.push([`${def.prefix}_MAX_TOKENS`, String(maxTokens), false]);
  if (capabilities) entries.push([TEXT_CAPABILITIES, JSON.stringify(capabilities), false]);

  db.transaction(() => {
    for (const [key, value, secret] of entries) {
      upsert.run(key, value, secret ? 1 : 0, now);
    }
    if (!apiKey) remove.run(`${def.prefix}_API_KEY`);
    if (def.id === "text" && !maxTokens) remove.run(`${def.prefix}_MAX_TOKENS`);
    if (def.id === "text" && !capabilities) remove.run(TEXT_CAPABILITIES);
  })();

  applyAiConnections(true);
  return listAiConnections();
}

export function saveAiConnection(input: AiConnectionInput): AiConnectionView[] {
  return storeConnection(prepareConnection(input));
}

function isTextUrl(value: string) {
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash;
  } catch {
    return false;
  }
}

export function hasStoredTextConnection() {
  return Boolean(getDatabase().prepare(`SELECT 1 FROM app_settings WHERE key IN (
    'AI_TEXT_BASE_URL','AI_TEXT_API_KEY','AI_TEXT_MODEL','AI_TEXT_FORMAT','AI_TEXT_MAX_TOKENS') LIMIT 1`).get());
}

export function getTextConnection(): AiConnectionValues & { capabilities?: JsonCapabilities } {
  const rows = new Map(readRows().map(row => [row.key, row]));
  const stored = readStored(DEFINITIONS.get("text")!, rows);
  if (stored?.decryptFailed) throw new JsonChatError("文本模型密钥无法解密，请联系管理员重新配置。", 503);
  const { baseUrl, apiKey, model } = stored ?? textEnvFallback();
  if (!isTextUrl(baseUrl) || !apiKey || !model || model.toLowerCase() === "mock") {
    throw new JsonChatError("未配置可用的文本模型，请联系管理员。", 503);
  }
  const limit = stored?.maxTokens ?? envTokenLimit();
  return { baseUrl: trimUrl(baseUrl), apiKey, model, ...(limit ? { maxTokens: limit } : {}),
    capabilities: stored ? readCapabilities(rows.get(TEXT_CAPABILITIES)) : undefined };
}

export async function probeAndSaveAiConnection(input: AiConnectionInput): Promise<AiConnectionView[]> {
  if (input.reset === true) {
    if (input.capability !== "text") throw new SettingsError("仅文本配置支持恢复默认值。");
    getDatabase().prepare(`DELETE FROM app_settings WHERE key IN (
      'AI_TEXT_BASE_URL','AI_TEXT_API_KEY','AI_TEXT_MODEL','AI_TEXT_FORMAT','AI_TEXT_MAX_TOKENS',?)`).run(TEXT_CAPABILITIES);
    applyAiConnections(true);
    return listAiConnections();
  }
  const candidate = prepareConnection(input);
  if (candidate.def.id !== "text") return storeConnection(candidate);
  if (!isTextUrl(candidate.baseUrl) || !candidate.apiKey || !asText(input.model, "模型名") || candidate.model.toLowerCase() === "mock") {
    throw new SettingsError("请填写有效文本接口地址、API Key 和真实模型名。接口地址不能包含账号、查询参数或片段。");
  }
  if (!isMasterKeyConfigured()) throw new SettingsError("未设置 STORYBLOOM_MASTER_KEY，无法保存密钥。", 503);
  candidate.baseUrl = trimUrl(candidate.baseUrl);
  const { baseUrl, apiKey, model, maxTokens } = candidate;
  let capabilities: JsonCapabilities;
  try {
    capabilities = await probeJsonCapabilities({ baseUrl, apiKey, model, ...(maxTokens ? { maxTokens } : {}) });
  } catch (error) {
    if (error instanceof JsonChatError) throw error;
    throw new JsonChatError("文本模型探测失败，请检查接口地址与模型配置。", 502);
  }
  return storeConnection(candidate, capabilities);
}
