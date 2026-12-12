import "server-only";

import { getDatabase, nowIso } from "@/lib/db/sqlite";
import {
  SettingsError,
  decryptSecret,
  encryptSecret,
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
  const provider = (process.env.STORY_TEXT_PROVIDER || "cpa").trim().toLowerCase();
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
        process.env.BAILIAN_TOKEN_KEY?.trim() || firstKey(process.env.DASHSCOPE_API_KEY),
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
    hint: "写故事、确认事实与识别照片。兼容 /chat/completions 的服务都填在这里。",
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
  source: "admin" | "env" | "unset";
  decryptFailed?: boolean;
  updatedAt?: string;
};

function readRows() {
  return getDatabase().prepare("SELECT * FROM app_settings").all() as SettingRow[];
}

function readStored(def: CapabilityDefinition, rows: Map<string, SettingRow>) {
  const base = rows.get(`${def.prefix}_BASE_URL`);
  const key = rows.get(`${def.prefix}_API_KEY`);
  const model = rows.get(`${def.prefix}_MODEL`);
  const format = rows.get(`${def.prefix}_FORMAT`);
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
        source: "admin" as const,
        decryptFailed: stored.decryptFailed,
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
      source: configured ? ("env" as const) : ("unset" as const),
    };
  });
}

export type AiConnectionInput = {
  capability?: unknown;
  baseUrl?: unknown;
  apiKey?: unknown;
  model?: unknown;
  format?: unknown;
};

function asText(value: unknown, label: string) {
  const text = typeof value === "string" ? value.trim() : "";
  if (text.length > MAX_VALUE_LENGTH) throw new SettingsError(`${label} 过长。`);
  return text;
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
    });
  }
}

export function saveAiConnection(input: AiConnectionInput): AiConnectionView[] {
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
  if (baseUrl && !/^https?:\/\//i.test(baseUrl)) {
    throw new SettingsError("接口地址需要以 http:// 或 https:// 开头。");
  }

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

  db.transaction(() => {
    for (const [key, value, secret] of entries) {
      upsert.run(key, value, secret ? 1 : 0, now);
    }
    if (!apiKey) remove.run(`${def.prefix}_API_KEY`);
  })();

  applyAiConnections(true);
  return listAiConnections();
}
