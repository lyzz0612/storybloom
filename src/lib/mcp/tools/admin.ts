import "server-only";

import { z } from "zod";
import { getAdminConfig } from "@/lib/admin/admin-session";
import { isAuditCategory, readAiAudit } from "@/lib/admin/ai-audit";
import {
  applyAiConnections,
  listAiConnections,
  probeAndSaveAiConnection,
  type AiConnectionView,
} from "@/lib/admin/ai-settings";
import {
  applyStoredSettings,
  isMasterKeyConfigured,
  listSettings,
  saveSettings,
  type SettingView,
} from "@/lib/admin/app-settings";
import { listAdminPrompts, savePromptOverride } from "@/lib/ai/prompts";
import {
  countUserStories,
  createUser,
  deleteUser,
  findUserById,
  listUsers,
  resetUserPassword,
  setUserDailyLimit,
  setUserDisabled,
  toPublicUser,
} from "@/lib/auth/users";
import {
  BOOK_ELEMENT_TEXT_LIMITS,
  BOOK_FONT_SIZE_LIMITS,
  bookElementSizeLimits,
  type BookFontSizes,
  type BookPageElementId,
} from "@/lib/book-layout";
import {
  createLayoutPreset,
  createStylePreset,
  deleteLayoutPreset,
  deleteStylePreset,
  getBookLabel,
  getBookPageElementDefaults,
  listLayoutPresets,
  listStylePresets,
  resetLayoutPreset,
  resetStylePreset,
  saveBookLabel,
  saveBookPageElementDefaults,
  updateLayoutPreset,
  updateStylePreset,
} from "@/lib/book-style-presets";
import { fontExportStatus, listBookFonts, resolveBookFont } from "@/lib/fonts/font-registry";
import {
  deleteUploadedFont,
  installUploadedFont,
  listFontAudit,
  setUploadedFontEnabled,
} from "@/lib/fonts/font-store";
import { getDailyFreeGenerationLimit } from "@/lib/storage";
import { readR2ConfigStatus } from "@/lib/storage/r2-config";
import { McpCommandError, type McpCommandDefinition, type McpToolDefinition } from "../types";

const SECRET_MASK = "••••••••";
const emptySchema = z.object({}).strict();
const idSchema = z.string().trim().min(1).max(80);
const dailyLimitSchema = z.number().int().min(0).max(10_000).nullable();

const CONFIRMATION = {
  disableUser: "SET_USER_DISABLED",
  resetPassword: "RESET_USER_PASSWORD",
  deleteUser: "DELETE_USER",
  saveAi: "SAVE_AI_CONFIG",
  clearAi: "CLEAR_AI_CONFIG",
  saveR2: "SAVE_R2_SETTINGS",
  clearR2: "CLEAR_R2_SETTINGS",
  saveSettings: "SAVE_APP_SETTINGS",
  clearSettings: "CLEAR_APP_SETTINGS",
  clearPrompt: "RESET_PROMPT",
  resetStyle: "RESET_STYLE_PRESET",
  deleteStyle: "DELETE_STYLE_PRESET",
  resetLayout: "RESET_LAYOUT_PRESET",
  deleteLayout: "DELETE_LAYOUT_PRESET",
  setFontEnabled: "SET_FONT_ENABLED",
  deleteFont: "DELETE_FONT",
} as const;

function withConfirmation<Shape extends z.ZodRawShape>(
  schema: z.ZodObject<Shape>,
  confirmation: string,
) {
  return schema.extend({ confirmation: z.literal(confirmation) }).strict();
}

function adminCommand<Input>(
  description: string,
  schema: z.ZodType<Input>,
  handler: (input: Input) => unknown | Promise<unknown>,
  confirmation?: string,
): McpCommandDefinition {
  return {
    description,
    schema,
    ...(confirmation ? { confirmation } : {}),
    handler: (context, input) => {
      if (context.principal.role !== "admin") {
        throw new McpCommandError("该命令仅管理员可用。");
      }
      return handler(input as Input);
    },
  };
}

function presentSetting(setting: SettingView) {
  const { value, ...metadata } = setting;
  const configured = Boolean(value) || Boolean(setting.decryptFailed);
  if (setting.secret) {
    return { ...metadata, configured, masked: configured ? SECRET_MASK : null };
  }
  return { ...metadata, configured, masked: null, value };
}

function presentAiConnection(connection: AiConnectionView) {
  const { apiKey, ...metadata } = connection;
  const configured = Boolean(apiKey) || Boolean(connection.decryptFailed);
  return {
    ...metadata,
    apiKey: { configured, masked: configured ? SECRET_MASK : null },
  };
}

function settingsResponse(group?: "text" | "image" | "audio" | "storage") {
  applyStoredSettings();
  const settings = listSettings()
    .filter(setting => !group || setting.group === group)
    .map(presentSetting);
  return { settings, masterKeyConfigured: isMasterKeyConfigured() };
}

function prepareAiSettings() {
  applyStoredSettings();
  applyAiConnections();
}

function aiResponse() {
  return {
    connections: listAiConnections().map(presentAiConnection),
    masterKeyConfigured: isMasterKeyConfigured(),
  };
}

function requireUser(id: string) {
  const user = findUserById(id);
  if (!user) throw new McpCommandError("没有找到这个用户。");
  return user;
}

function requirePrompt(id: string) {
  const prompt = listAdminPrompts().find(item => item.id === id);
  if (!prompt) throw new McpCommandError("没有找到这个提示词分类。");
  return prompt;
}

function requireStylePreset(id: string) {
  const preset = listStylePresets().find(item => item.id === id);
  if (!preset) throw new McpCommandError("没有找到这个画风预设。");
  return preset;
}

function requireLayoutPreset(id: string) {
  const preset = listLayoutPresets().find(item => item.id === id);
  if (!preset) throw new McpCommandError("没有找到这个版式预设。");
  return preset;
}

function requireUploadedFont(id: string) {
  const font = resolveBookFont(id);
  if (!font) throw new McpCommandError("没有找到这个字体。");
  if (font.source !== "upload") throw new McpCommandError("内置字体不能执行此操作。");
  return font;
}

function adminActor() {
  return process.env.ADMIN_ACCOUNT?.trim() || "admin";
}

const userCreateSchema = z.object({
  username: z.string().trim().min(2).max(32).regex(/^[A-Za-z0-9_.-]+$/),
  password: z.string().min(6).max(256),
  displayName: z.string().trim().max(60).nullable().optional(),
  dailyLimit: dailyLimitSchema.optional(),
}).strict();

const userDisableSchema = withConfirmation(z.object({
  id: idSchema,
  disabled: z.boolean(),
}), CONFIRMATION.disableUser);

const userDailyLimitSchema = z.object({
  id: idSchema,
  dailyLimit: dailyLimitSchema,
}).strict();

const userResetPasswordSchema = withConfirmation(z.object({
  id: idSchema,
  password: z.string().min(6).max(256),
}), CONFIRMATION.resetPassword);

const userDeleteSchema = withConfirmation(z.object({ id: idSchema }), CONFIRMATION.deleteUser);

const adminUserTool: McpToolDefinition = {
  name: "admin_user",
  title: "管理员用户管理",
  description: "管理普通用户账号、每日额度与密码；不会返回密码哈希或 MCP 密钥。",
  commands: {
    list: adminCommand("列出全部普通用户、作品数与默认每日额度。", emptySchema, () => ({
      users: listUsers().map(row => ({
        ...toPublicUser(row),
        storyCount: countUserStories(row.id),
      })),
      defaultDailyLimit: getDailyFreeGenerationLimit(),
    })),
    create: adminCommand("创建普通用户；dailyLimit 为 null 或省略时使用系统默认值。", userCreateSchema, async input => ({
      user: toPublicUser(await createUser({
        username: input.username,
        password: input.password,
        displayName: input.displayName,
        dailyLimit: input.dailyLimit,
      })),
    })),
    disable: adminCommand("停用或重新启用用户；disabled=true 会同时注销该用户的会话。", userDisableSchema, input => {
      requireUser(input.id);
      if (!setUserDisabled(input.id, input.disabled)) throw new McpCommandError("没有找到这个用户。");
      return { user: toPublicUser(requireUser(input.id)) };
    }, CONFIRMATION.disableUser),
    dailyLimit: adminCommand("设置用户每日生成额度；dailyLimit=null 恢复系统默认值。", userDailyLimitSchema, input => {
      requireUser(input.id);
      if (!setUserDailyLimit(input.id, input.dailyLimit)) throw new McpCommandError("没有找到这个用户。");
      return { user: toPublicUser(requireUser(input.id)) };
    }),
    resetPassword: adminCommand("重置用户密码并注销其全部会话；不会返回新密码。", userResetPasswordSchema, async input => {
      requireUser(input.id);
      if (!await resetUserPassword(input.id, input.password)) throw new McpCommandError("没有找到这个用户。");
      return { user: toPublicUser(requireUser(input.id)) };
    }, CONFIRMATION.resetPassword),
    delete: adminCommand("永久删除用户及其全部内容与媒体。", userDeleteSchema, async input => {
      requireUser(input.id);
      if (!await deleteUser(input.id)) throw new McpCommandError("没有找到这个用户。");
      return { deleted: true, id: input.id };
    }, CONFIRMATION.deleteUser),
  },
};

const aiSetSchema = withConfirmation(z.object({
  capability: z.enum(["text", "image", "speech"]),
  baseUrl: z.string().trim().max(2048),
  apiKey: z.string().trim().max(2048),
  model: z.string().trim().max(2048),
  format: z.enum(["openai-chat", "openai-images", "dashscope-image", "hf-inference", "gemini-tts"]).optional(),
  maxTokens: z.number().int().min(64).max(1_000_000).nullable().optional(),
}), CONFIRMATION.saveAi);

const aiClearSchema = withConfirmation(z.object({
  capability: z.literal("text"),
}), CONFIRMATION.clearAi);

const r2ValuesSchema = z.object({
  R2_ENDPOINT: z.string().max(4096).optional(),
  R2_BUCKET: z.string().max(4096).optional(),
  R2_ACCESS_KEY_ID: z.string().max(4096).optional(),
  R2_SECRET_ACCESS_KEY: z.string().max(4096).optional(),
  R2_DIRECTORY: z.string().max(4096).optional(),
}).strict().refine(value => Object.values(value).some(item => item !== undefined), {
  message: "至少提供一个 R2 配置项。",
});

const r2SetSchema = withConfirmation(z.object({ values: r2ValuesSchema }), CONFIRMATION.saveR2);
const r2ClearSchema = withConfirmation(emptySchema, CONFIRMATION.clearR2);
const R2_SETTING_KEYS = [
  "R2_ENDPOINT",
  "R2_BUCKET",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "R2_DIRECTORY",
] as const;

const settingsListSchema = z.object({
  group: z.enum(["text", "image", "audio", "storage"]).optional(),
}).strict();

const settingsSetSchema = withConfirmation(z.object({
  values: z.record(z.string().max(4096)).refine(value => Object.keys(value).length > 0, {
    message: "至少提供一个配置项。",
  }),
}), CONFIRMATION.saveSettings);

const settingsClearSchema = withConfirmation(z.object({
  keys: z.array(z.string().trim().min(1).max(80)).min(1).max(40),
}), CONFIRMATION.clearSettings);

const promptListSchema = z.object({ id: idSchema.optional() }).strict();
const promptSetSchema = z.object({
  id: idSchema,
  system: z.string().trim().min(1).max(30_000),
}).strict();
const promptClearSchema = withConfirmation(z.object({ id: idSchema }), CONFIRMATION.clearPrompt);

const adminConfigTool: McpToolDefinition = {
  name: "admin_config",
  title: "管理员配置",
  description: "查看、覆盖或清空 AI、R2、应用设置与提示词；所有敏感值仅返回掩码、配置状态和来源。",
  commands: {
    aiList: adminCommand("查看文本、插画和朗读 AI 连接；API Key 仅以 masked/configured 返回。", emptySchema, () => {
      prepareAiSettings();
      return aiResponse();
    }),
    aiSet: adminCommand("完整覆盖一种 AI 连接；文本连接会先探测，可能产生少量费用。", aiSetSchema, async input => {
      prepareAiSettings();
      await probeAndSaveAiConnection({
        capability: input.capability,
        baseUrl: input.baseUrl,
        apiKey: input.apiKey,
        model: input.model,
        format: input.format,
        maxTokens: input.maxTokens,
      });
      return aiResponse();
    }, CONFIRMATION.saveAi),
    aiClear: adminCommand("清除后台保存的文本 AI 连接与探测结果，恢复环境变量配置。", aiClearSchema, async input => {
      prepareAiSettings();
      await probeAndSaveAiConnection({ capability: input.capability, reset: true });
      return aiResponse();
    }, CONFIRMATION.clearAi),
    r2List: adminCommand("查看 R2 设置与就绪状态；凭证仅以 masked/configured 返回。", emptySchema, () => ({
      ...settingsResponse("storage"),
      status: readR2ConfigStatus(),
    })),
    r2Set: adminCommand("覆盖一个或多个 R2 后台设置；未提供的字段保持不变。", r2SetSchema, input => {
      applyStoredSettings();
      saveSettings(input.values);
      return { ...settingsResponse("storage"), status: readR2ConfigStatus() };
    }, CONFIRMATION.saveR2),
    r2Clear: adminCommand("清空全部 R2 后台覆盖并恢复环境变量配置。", r2ClearSchema, () => {
      applyStoredSettings();
      saveSettings(Object.fromEntries(R2_SETTING_KEYS.map(key => [key, null])));
      return { ...settingsResponse("storage"), status: readR2ConfigStatus() };
    }, CONFIRMATION.clearR2),
    settingsList: adminCommand("按可选分组查看应用设置；secret 字段绝不返回明文。", settingsListSchema, input => (
      settingsResponse(input.group)
    )),
    settingsSet: adminCommand("覆盖一项或多项应用设置；键名必须与后台支持的配置一致。", settingsSetSchema, input => {
      applyStoredSettings();
      saveSettings(input.values);
      return settingsResponse();
    }, CONFIRMATION.saveSettings),
    settingsClear: adminCommand("按配置键清空后台覆盖并恢复环境变量值。", settingsClearSchema, input => {
      applyStoredSettings();
      saveSettings(Object.fromEntries(input.keys.map(key => [key, null])));
      return settingsResponse();
    }, CONFIRMATION.clearSettings),
    promptList: adminCommand("查看全部提示词，或以 id 查询单个分类。", promptListSchema, input => {
      if (input.id) return { prompts: [requirePrompt(input.id)] };
      return { prompts: listAdminPrompts() };
    }),
    promptSet: adminCommand("覆盖指定分类的可编辑系统提示词。", promptSetSchema, input => {
      requirePrompt(input.id);
      return { prompts: savePromptOverride({ id: input.id, system: input.system }) };
    }),
    promptClear: adminCommand("清除提示词覆盖，恢复代码内置默认内容。", promptClearSchema, input => {
      requirePrompt(input.id);
      return { prompts: savePromptOverride({ id: input.id, reset: true }) };
    }, CONFIRMATION.clearPrompt),
  },
};

const colorSchema = z.string().regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, "颜色必须是 #rgb 或 #rrggbb。");
const fontIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,80}$/);

const styleFieldsSchema = z.object({
  name: z.string().trim().min(1).max(40),
  spine: z.string().trim().min(1).max(10_000),
  styleLock: z.string().trim().min(1).max(10_000),
  palette: z.string().trim().min(1).max(10_000),
}).strict();
const styleUpdateSchema = styleFieldsSchema.extend({ id: idSchema }).strict();
const styleResetSchema = withConfirmation(z.object({ id: idSchema }), CONFIRMATION.resetStyle);
const styleDeleteSchema = withConfirmation(z.object({ id: idSchema }), CONFIRMATION.deleteStyle);

function fontSizeSchema(key: keyof BookFontSizes) {
  const limits = BOOK_FONT_SIZE_LIMITS[key];
  return z.number().finite().min(limits.min).max(limits.max);
}

const layoutFieldsSchema = z.object({
  name: z.string().trim().min(1).max(40),
  paper: colorSchema,
  ink: colorSchema,
  accent: colorSchema,
  font: z.enum(["serif", "sans"]),
  fontId: z.union([fontIdSchema, z.literal(""), z.null()]).optional(),
  sizes: z.object({
    body: fontSizeSchema("body"),
    coverTitle: fontSizeSchema("coverTitle"),
    coverSummary: fontSizeSchema("coverSummary"),
    backText: fontSizeSchema("backText"),
    brand: fontSizeSchema("brand"),
  }).strict(),
}).strict();
const layoutUpdateSchema = layoutFieldsSchema.extend({ id: idSchema }).strict();
const layoutResetSchema = withConfirmation(z.object({ id: idSchema }), CONFIRMATION.resetLayout);
const layoutDeleteSchema = withConfirmation(z.object({ id: idSchema }), CONFIRMATION.deleteLayout);

function fontPayload() {
  return {
    fonts: listBookFonts({ includeDisabled: true }),
    audit: listFontAudit(10),
    export: fontExportStatus(),
  };
}

const base64Schema = z.string().min(4).max(15_000_000).regex(
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/,
  "必须是有效的标准 base64，不要包含 data URL 前缀。",
);

const fontRegisterSchema = z.object({
  fileName: z.string().trim().min(1).max(255),
  contentBase64: base64Schema,
  name: z.string().trim().max(40).optional(),
  usage: z.enum(["title", "body"]),
  kind: z.enum(["serif", "sans"]).optional(),
  licenseConfirmed: z.literal(true),
  licenseText: z.string().max(1000).optional(),
}).strict();

const fontSetEnabledSchema = withConfirmation(z.object({
  id: idSchema,
  enabled: z.boolean(),
}), CONFIRMATION.setFontEnabled);
const fontDeleteSchema = withConfirmation(z.object({ id: idSchema }), CONFIRMATION.deleteFont);

function elementOverrideSchema(id: BookPageElementId) {
  const sizeLimits = bookElementSizeLimits(id);
  return z.object({
    text: z.string().max(BOOK_ELEMENT_TEXT_LIMITS[id]).optional(),
    size: z.number().finite().min(sizeLimits.min).max(sizeLimits.max).optional(),
    font: z.enum(["serif", "sans"]).optional(),
    fontId: z.union([fontIdSchema, z.literal("")]).optional(),
    color: colorSchema.optional(),
    x: z.number().finite().min(0).max(100).optional(),
    y: z.number().finite().min(0).max(100).optional(),
  }).strict();
}

const elementOverridesSchema = z.object({
  coverTitle: elementOverrideSchema("coverTitle").optional(),
  coverLabel: elementOverrideSchema("coverLabel").optional(),
  coverSummary: elementOverrideSchema("coverSummary").optional(),
  backText: elementOverrideSchema("backText").optional(),
  backLabel: elementOverrideSchema("backLabel").optional(),
  backNote: elementOverrideSchema("backNote").optional(),
}).strict();

const pageElementDefaultsSchema = z.object({
  cover: elementOverridesSchema.optional(),
  back: elementOverridesSchema.optional(),
}).strict();

const labelUpdateSchema = z.object({
  text: z.string().max(40).optional(),
  note: z.string().max(40).optional(),
  elements: pageElementDefaultsSchema.optional(),
}).strict().refine(input => (
  input.text !== undefined || input.note !== undefined || input.elements !== undefined
), { message: "至少提供 text、note 或 elements 中的一项。" });

const adminDesignTool: McpToolDefinition = {
  name: "admin_design",
  title: "管理员设计资产",
  description: "管理画风与版式预设、字体注册和封面封底标签及文字默认样式。",
  commands: {
    styleList: adminCommand("列出全部画风预设，包含默认与内置标记。", emptySchema, () => ({ presets: listStylePresets() })),
    styleCreate: adminCommand("新增画风预设。", styleFieldsSchema, input => {
      createStylePreset(input);
      return { presets: listStylePresets() };
    }),
    styleUpdate: adminCommand("完整修改指定画风预设。", styleUpdateSchema, input => {
      requireStylePreset(input.id);
      updateStylePreset(input);
      return { presets: listStylePresets() };
    }),
    styleReset: adminCommand("将内置画风预设恢复为代码内置默认内容。", styleResetSchema, input => {
      requireStylePreset(input.id);
      resetStylePreset(input.id);
      return { presets: listStylePresets() };
    }, CONFIRMATION.resetStyle),
    styleDelete: adminCommand("删除非默认画风预设；引用它的内容将回落到默认画风。", styleDeleteSchema, input => {
      requireStylePreset(input.id);
      deleteStylePreset(input.id);
      return { presets: listStylePresets() };
    }, CONFIRMATION.deleteStyle),
    layoutList: adminCommand("列出全部版式预设，包含默认与内置标记。", emptySchema, () => ({ presets: listLayoutPresets() })),
    layoutCreate: adminCommand("新版式预设；fontId 省略、空字符串或 null 时使用 serif/sans 默认字体栈。", layoutFieldsSchema, input => {
      createLayoutPreset(input);
      return { presets: listLayoutPresets() };
    }),
    layoutUpdate: adminCommand("完整修改指定版式预设。", layoutUpdateSchema, input => {
      requireLayoutPreset(input.id);
      updateLayoutPreset(input);
      return { presets: listLayoutPresets() };
    }),
    layoutReset: adminCommand("将内置版式预设恢复为代码内置默认内容。", layoutResetSchema, input => {
      requireLayoutPreset(input.id);
      resetLayoutPreset(input.id);
      return { presets: listLayoutPresets() };
    }, CONFIRMATION.resetLayout),
    layoutDelete: adminCommand("删除非默认版式预设；引用它的内容将回落到默认版式。", layoutDeleteSchema, input => {
      requireLayoutPreset(input.id);
      deleteLayoutPreset(input.id);
      return { presets: listLayoutPresets() };
    }, CONFIRMATION.deleteLayout),
    fontList: adminCommand("列出内置与上传字体、最近字体审计和导出状态。", emptySchema, fontPayload),
    fontRegister: adminCommand(
      "以标准 base64 注册 TTF/OTF/WOFF2 字体，必须确认授权；复用现有安全安装服务，受 MCP 请求大小限制。",
      fontRegisterSchema,
      async input => {
        const bytes = Buffer.from(input.contentBase64, "base64");
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(bytes);
            controller.close();
          },
        });
        const installed = await installUploadedFont({
          stream,
          fileName: input.fileName,
          name: input.name,
          usage: input.usage,
          kind: input.kind,
          licenseConfirmed: input.licenseConfirmed,
          licenseText: input.licenseText,
          actor: adminActor(),
        });
        return { fontId: installed.id, ...fontPayload() };
      },
    ),
    fontSetEnabled: adminCommand("启用或停用上传字体；停用后已发布绘本会回落默认字体。", fontSetEnabledSchema, input => {
      requireUploadedFont(input.id);
      setUploadedFontEnabled(input.id, input.enabled, adminActor());
      return fontPayload();
    }, CONFIRMATION.setFontEnabled),
    fontDelete: adminCommand("永久删除上传字体；内置字体不可删除。", fontDeleteSchema, async input => {
      requireUploadedFont(input.id);
      await deleteUploadedFont(input.id, adminActor());
      return fontPayload();
    }, CONFIRMATION.deleteFont),
    labelGet: adminCommand("查看封面主标签、封底副标签与各文字元素的默认样式。", emptySchema, () => ({
      label: getBookLabel(),
      elements: getBookPageElementDefaults(),
    })),
    labelUpdate: adminCommand("修改书籍标签和/或封面封底文字元素默认样式；未提供的元素分组保持不变。", labelUpdateSchema, input => {
      const elements = input.elements === undefined
        ? getBookPageElementDefaults()
        : saveBookPageElementDefaults(input.elements);
      const label = saveBookLabel({ text: input.text, note: input.note });
      return { label, elements };
    }),
  },
};

const aiAuditSchema = z.object({ category: idSchema.optional() }).strict();
const fontAuditSchema = z.object({
  limit: z.number().int().min(1).max(100).optional(),
}).strict();

const adminAuditTool: McpToolDefinition = {
  name: "admin_audit",
  title: "管理员审计与状态",
  description: "查询 AI 调用审计、字体操作审计以及不包含敏感明文的系统状态。",
  commands: {
    ai: adminCommand("查询指定 AI 分类最近 10 条调用；省略 category 时使用 story_prose，并返回所有分类及计数。", aiAuditSchema, input => {
      const category = input.category ?? "story_prose";
      if (!isAuditCategory(category)) throw new McpCommandError("没有找到这个 AI 审计分类。");
      return readAiAudit(category);
    }),
    font: adminCommand("查询字体上传、启停和删除审计，limit 默认为 10、最大 100。", fontAuditSchema, input => ({
      records: listFontAudit(input.limit ?? 10),
    })),
    status: adminCommand("查看管理员配置、主密钥、R2、字体导出及进程运行状态；不返回任何敏感明文。", emptySchema, () => ({
      adminConfigured: getAdminConfig().configured,
      masterKeyConfigured: isMasterKeyConfigured(),
      r2: readR2ConfigStatus(),
      fontExport: fontExportStatus(),
      runtime: {
        node: process.version,
        uptimeSeconds: Math.round(process.uptime()),
      },
    })),
  },
};

export const adminMcpTools: McpToolDefinition[] = [
  adminUserTool,
  adminConfigTool,
  adminDesignTool,
  adminAuditTool,
];
