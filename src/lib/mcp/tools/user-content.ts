import "server-only";

import { nanoid } from "nanoid";
import { z } from "zod";
import { deleteAccountContent, summarizeAccount } from "@/lib/account/account-store";
import { getTextConnection } from "@/lib/admin/ai-settings";
import {
  currentQuotaDay,
  getRemainingGenerations,
  QUOTA_EXHAUSTED_MESSAGE,
  reserveGeneration,
} from "@/lib/auth/quota";
import { getBook, listBooks, setBookPublic } from "@/lib/books/book-store";
import type { PublishedBook } from "@/lib/books/book-model";
import { deleteBook } from "@/lib/books/book-publish-store";
import { recognizeDraftCharactersIfEmpty } from "@/lib/draft-cast";
import { currentRevision } from "@/lib/drafts/draft-model";
import { createDraftFromBook } from "@/lib/drafts/draft-store";
import { getValue } from "@/lib/db/kv";
import { getRemainingFamilyCharacterGenerations } from "@/lib/family-character-generation";
import {
  deleteFamilyCharacter,
  familyPhotoUrls,
  getFamilyCharacter,
  listFamilyCharacters,
  newFamilyCharacterId,
  upsertFamilyCharacter,
  type FamilyCharacterRow,
} from "@/lib/family/family-store";
import { deleteFamilyVoice } from "@/lib/family/family-voice-store";
import { canAccessGenerationResource, getGenerationPrincipalIds } from "@/lib/generation-authorization";
import { inspirationSchema } from "@/lib/inspirations/inspiration-model";
import {
  createInspiration,
  deleteInspiration,
  getInspiration,
  listInspirations,
  updateInspiration,
} from "@/lib/inspirations/inspiration-store";
import { createUserStoryAssetPrincipal } from "@/lib/story-asset-principal";
import { buildStoryVisualBible } from "@/lib/story-visual-bible";
import { isStoryboardPageCount } from "@/lib/storyboard-split";
import { boardFailure, boardInstruction, generateBoard } from "@/lib/stories/board-ai";
import {
  STORY_TEXT_MAX_LENGTH,
  STORY_TEXT_SOURCES,
  STORY_TEXT_TITLE_MAX_LENGTH,
  type StoryText,
} from "@/lib/stories/story-text-model";
import {
  createStoryText,
  deleteStoryText,
  getStoryText,
  listStoryTexts,
  saveStoryText,
} from "@/lib/stories/story-text-store";
import { getCachedStory, getCachedTextGenerationTask } from "@/lib/storage";
import { generateAndPersistStory } from "@/lib/text-generation-executor";
import { isStaleTextGenerationTask } from "@/lib/text-generation-task";
import type { GenerateResponse, GeneratedStory, StoryInput, StoryPage } from "@/types";
import { McpCommandError, requireOwned, type McpToolDefinition } from "../types";

const emptyInput = z.object({}).strict();
const inspirationId = z.string().uuid();
const storyId = z.string().regex(/^[A-Za-z0-9_-]{1,80}$/);
const bookId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const generationTaskId = z.string().regex(/^[A-Za-z0-9_-]{12,80}$/);

const DELETE_ACCOUNT_CONTENT = "DELETE_MY_CONTENT";
const DELETE_INSPIRATION = "DELETE_INSPIRATION";
const DELETE_STORY = "DELETE_STORY";
const DELETE_BOOK = "DELETE_BOOK";
const DELETE_CHARACTER = "DELETE_CHARACTER";

function presentStorySummary(story: StoryText) {
  return {
    id: story.id,
    title: story.title,
    source: story.source,
    hasDraft: Boolean(story.hasDraft),
    textLength: story.text.length,
    preview: story.text.slice(0, 160),
    createdAt: story.createdAt,
    updatedAt: story.updatedAt,
  };
}

function presentBookSummary(book: PublishedBook) {
  return {
    id: book.id,
    draftId: book.draftId,
    title: book.title,
    style: book.style,
    theme: book.theme,
    summary: book.summary,
    isbn: book.isbn,
    category: book.category,
    categoryId: book.categoryId,
    pageCount: book.pageCount,
    isPublic: book.isPublic,
    publishedAt: book.publishedAt,
    createdAt: book.createdAt,
    updatedAt: book.updatedAt,
  };
}

function presentBook(book: PublishedBook) {
  return {
    ...presentBookSummary(book),
    pages: [...book.pages]
      .sort((left, right) => left.page - right.page)
      .map(page => ({
        kind: page.kind,
        page: page.page,
        text: page.text,
        hasImage: Boolean(page.imageUrl),
      })),
    characters: book.characters.map(character => ({
      name: character.name,
      role: character.role,
      appearance: character.appearance,
      familyCharacterId: character.familyCharacterId,
    })),
  };
}

function presentCharacter(character: FamilyCharacterRow) {
  const urls = familyPhotoUrls([character]);
  return {
    id: character.id,
    displayName: character.display_name,
    relationship: character.relationship,
    groupId: character.group_id,
    kind: character.kind,
    description: character.description,
    cartoonize: character.cartoonize,
    status: character.status,
    errorMessage: character.error_message,
    sortOrder: character.sort_order,
    sourceCrop: character.source_crop,
    canonicalCrop: character.canonical_crop,
    canonicalGenerationCount: character.canonical_generation_count,
    remainingGenerations: getRemainingFamilyCharacterGenerations(character.canonical_generation_count),
    photos: {
      ...(character.source_photo_path && urls[character.source_photo_path]
        ? { source: urls[character.source_photo_path] }
        : {}),
      ...(character.canonical_photo_path && urls[character.canonical_photo_path]
        ? { canonical: urls[character.canonical_photo_path] }
        : {}),
    },
    createdAt: character.created_at,
    updatedAt: character.updated_at,
  };
}

function presentGeneratedPages(pages: StoryPage[]) {
  return pages.map(page => ({
    page: page.page,
    zhText: page.zhText,
    enText: page.enText,
    illustrationPrompt: page.illustrationPrompt,
    castIds: page.castIds,
    imageStatus: page.imageStatus,
  }));
}

function presentGenerationResult(result: GenerateResponse) {
  return {
    storyId: result.storyId,
    coverTitle: result.coverTitle,
    totalPages: result.totalPages,
    generationMode: result.generationMode,
    imagesPending: result.imagesPending,
    pages: presentGeneratedPages(result.pages),
  };
}

function presentCachedStory(story: GeneratedStory) {
  return {
    storyId: story.id,
    coverTitle: story.coverTitle,
    totalPages: story.pages.length,
    generationMode: story.generationMode,
    imagesPending: !story.pages.every(page => page.imageStatus === "complete" && Boolean(page.imageUrl)),
    pages: presentGeneratedPages(story.pages),
  };
}

function generationPrincipals(userId: string) {
  const principal = createUserStoryAssetPrincipal(userId);
  return { anonymousPrincipal: principal, userPrincipal: principal };
}

const inspirationCreateInput = inspirationSchema.strict();
const inspirationUpdateInput = inspirationSchema.partial().extend({ id: inspirationId }).strict()
  .refine(value => Object.keys(value).some(key => key !== "id"), "至少需要修改一个字段。");
const inspirationDeleteInput = z.object({
  id: inspirationId,
  confirmation: z.literal(DELETE_INSPIRATION),
}).strict();

const storyCreateInput = z.object({
  title: z.string().trim().max(STORY_TEXT_TITLE_MAX_LENGTH).optional(),
  text: z.string().min(1).max(STORY_TEXT_MAX_LENGTH),
  source: z.enum(STORY_TEXT_SOURCES).optional(),
}).strict();
const storyUpdateInput = z.object({
  id: storyId,
  title: z.string().trim().max(STORY_TEXT_TITLE_MAX_LENGTH).optional(),
  text: z.string().min(1).max(STORY_TEXT_MAX_LENGTH).optional(),
}).strict().refine(value => value.title !== undefined || value.text !== undefined, "至少需要修改标题或正文。");
const storyDeleteInput = z.object({
  id: storyId,
  confirmation: z.literal(DELETE_STORY),
}).strict();

const storyGenerateInput = z.object({
  childName: z.string().trim().min(1).max(20),
  narrativePerspective: z.enum(["third-person", "first-person"]).optional(),
  ageGroup: z.enum(["2-3", "4-5", "6-8"]),
  favoriteToy: z.string().trim().max(80).optional(),
  favoriteFood: z.string().trim().max(80).optional(),
  bestFriend: z.string().trim().max(80).optional(),
  otherDetails: z.string().trim().max(200).optional(),
  theme: z.enum(["courage", "friendship", "nature", "family", "fear", "creativity", "custom"]),
  customTheme: z.string().max(100).optional(),
  parentFacts: z.string().trim().max(300).optional(),
  allowedImaginations: z.string().trim().max(300).optional(),
  storyTreatment: z.enum(["documentary", "warm-imagination", "fairytale"]).optional(),
  style: z.string().trim().min(1).max(128),
  language: z.enum(["zh-en", "en-zh", "zh", "en"]),
  characterDescription: z.string().max(1200).optional(),
  dedication: z.string().max(100).optional(),
}).strict();

const storyBoardInput = z.object({
  storyId,
  pageCount: z.number().int().refine(isStoryboardPageCount, "页数必须是 4 的倍数，且不少于 4 页。"),
  instruction: boardInstruction,
}).strict();

type BoardTask = {
  updatedAt: string;
  result: { status: "pending" } | { status: "failed"; error: string } | ({
    status: "complete";
    pages: string[];
    descriptions: string[];
    coverDescription: string;
    backDescription: string;
  });
};

const characterUpsertInput = z.object({
  id: z.string().uuid().optional(),
  display_name: z.string().trim().min(1).max(40),
  relationship: z.string().trim().max(20).optional(),
  group_id: z.string().uuid().nullable().optional(),
  kind: z.enum(["person", "pet"]),
  description: z.string().trim().max(500).optional(),
  source_photo_path: z.string().max(512).nullable().optional(),
  canonical_photo_path: z.string().max(512).nullable().optional(),
  source_crop: z.unknown().optional(),
  canonical_crop: z.unknown().optional(),
  cartoonize: z.boolean().optional(),
  status: z.enum(["draft", "source_uploaded", "processing", "ready", "failed"]).optional(),
  sort_order: z.number().int().min(0).max(10000).optional(),
}).strict();

export const accountTool = {
  name: "account",
  title: "账户与额度",
  description: "读取当前 MCP 密钥对应的账户、生成额度和内容统计，或确认后删除该账户的内容。",
  commands: {
    me: {
      description: "返回当前账户的 id、用户名和显示名；身份只来自 MCP 密钥。",
      schema: emptyInput,
      handler: (context) => {
        const user = context.requireUser();
        return { user: { id: user.id, username: user.username, displayName: user.displayName } };
      },
    },
    quota: {
      description: "返回当前账户按中国时区日期计算的每日生成额度、已用量和剩余量；remaining=null 表示不限量。",
      schema: emptyInput,
      handler: (context) => {
        const user = context.requireUser();
        return { day: currentQuotaDay(), quota: getRemainingGenerations(user) };
      },
    },
    summary: {
      description: "统计当前账户的灵感、故事文本、草稿、绘本、家庭角色和声音数量。",
      schema: emptyInput,
      handler: (context) => ({ counts: summarizeAccount(context.requireUser().id) }),
    },
    delete_content: {
      description: `永久删除当前账户的灵感、故事、草稿、绘本、家庭角色、声音及相关媒体，但保留登录账户。需要 confirmation=${DELETE_ACCOUNT_CONTENT}。`,
      schema: z.object({ confirmation: z.literal(DELETE_ACCOUNT_CONTENT) }).strict(),
      confirmation: DELETE_ACCOUNT_CONTENT,
      handler: async (context) => {
        const user = context.requireUser();
        await deleteAccountContent(user.id);
        return { ok: true, counts: summarizeAccount(user.id) };
      },
    },
  },
} satisfies McpToolDefinition;

export const creationTool = {
  name: "creation",
  title: "灵感与故事创作",
  description: "管理当前用户的灵感与故事文本，并复用现有 AI 服务同步生成故事文字或分镜、查询已有异步任务。",
  commands: {
    inspiration_list: {
      description: "列出当前账户的全部灵感；照片只返回访问 URL，不返回图片数据。",
      schema: emptyInput,
      handler: (context) => ({ inspirations: listInspirations(context.requireUser().id) }),
    },
    inspiration_get: {
      description: "读取当前账户的一条灵感及其照片 URL。",
      schema: z.object({ id: inspirationId }).strict(),
      handler: (context, input: { id: string }) => ({
        inspiration: requireOwned(getInspiration(context.requireUser().id, input.id), "没有找到这条灵感。"),
      }),
    },
    inspiration_create: {
      description: "创建灵感。photos 可包含 PNG/JPEG/WebP data URL，最多 6 张；沿用现有照片转码与存储服务。",
      schema: inspirationCreateInput,
      handler: async (context, input) => ({
        inspiration: await createInspiration(context.requireUser().id, input),
      }),
    },
    inspiration_update: {
      description: "局部更新灵感；未提供的字段保持不变，photos 若提供则按现有服务规则保留已有照片或新增照片。",
      schema: inspirationUpdateInput,
      handler: async (context, input: { id: string } & Record<string, unknown>) => {
        const { id, ...patch } = input;
        const inspiration = requireOwned(
          await updateInspiration(context.requireUser().id, id, patch),
          "没有找到这条灵感。",
        );
        return { inspiration };
      },
    },
    inspiration_delete: {
      description: `永久删除一条灵感及其照片。需要 confirmation=${DELETE_INSPIRATION}。`,
      schema: inspirationDeleteInput,
      confirmation: DELETE_INSPIRATION,
      handler: async (context, input: { id: string }) => {
        const user = context.requireUser();
        requireOwned(getInspiration(user.id, input.id), "没有找到这条灵感。");
        requireOwned(await deleteInspiration(user.id, input.id), "没有找到这条灵感。");
        return { ok: true, id: input.id };
      },
    },
    story_list: {
      description: "列出故事文本摘要、正文长度与预览；完整正文请使用 story_get。",
      schema: emptyInput,
      handler: (context) => ({ stories: listStoryTexts(context.requireUser().id).map(presentStorySummary) }),
    },
    story_get: {
      description: "读取当前账户的一篇故事文本及是否已有草稿。",
      schema: z.object({ id: storyId }).strict(),
      handler: (context, input: { id: string }) => ({
        story: requireOwned(getStoryText(context.requireUser().id, input.id), "没有找到这个故事。"),
      }),
    },
    story_create: {
      description: `保存故事文本，正文最长 ${STORY_TEXT_MAX_LENGTH} 字；source 可选 written、pasted、idea、generated。`,
      schema: storyCreateInput,
      handler: (context, input) => ({ story: createStoryText(context.requireUser().id, input) }),
    },
    story_update: {
      description: "局部更新故事标题或正文；清空标题时会按现有规则从正文重新取名。",
      schema: storyUpdateInput,
      handler: (context, input: { id: string; title?: string; text?: string }) => {
        const { id, ...patch } = input;
        return {
          story: requireOwned(saveStoryText(context.requireUser().id, id, patch), "没有找到这个故事。"),
        };
      },
    },
    story_delete: {
      description: `永久删除故事文本；已有草稿会保留但解除故事关联。需要 confirmation=${DELETE_STORY}。`,
      schema: storyDeleteInput,
      confirmation: DELETE_STORY,
      handler: (context, input: { id: string }) => {
        const user = context.requireUser();
        requireOwned(getStoryText(user.id, input.id), "没有找到这个故事。");
        requireOwned(deleteStoryText(user.id, input.id), "没有找到这个故事。");
        return { ok: true, id: input.id };
      },
    },
    story_generate: {
      description: "同步调用现有故事文本生成服务并缓存生成结果，消耗一次每日额度；只生成 8 页文字，不生成插画、不写入故事文本列表，也不创建异步 taskId。",
      schema: storyGenerateInput,
      handler: async (context, input: z.input<typeof storyGenerateInput>) => {
        const user = context.requireUser();
        const quota = reserveGeneration(user);
        if (!quota.success) throw new McpCommandError(QUOTA_EXHAUSTED_MESSAGE(quota.limit));
        const id = nanoid(12);
        try {
          const baseInput: StoryInput = { ...input, familyCharacters: undefined };
          const storyInput: StoryInput = { ...baseInput, visualBible: buildStoryVisualBible(baseInput) };
          const generated = await generateAndPersistStory({
            storyId: id,
            storyInput,
            familyCharacters: [],
            dailyLimit: quota.limit,
            freeGenerationsRemaining: quota.remaining ?? undefined,
            reviewBeforeIllustrations: false,
            generationPrincipalIds: getGenerationPrincipalIds(generationPrincipals(user.id)),
          });
          return {
            mode: "sync",
            status: "complete",
            result: presentGenerationResult(generated.response),
            quota: { limit: quota.limit, remaining: quota.remaining },
          };
        } catch {
          await quota.release().catch(() => undefined);
          throw new McpCommandError("故事生成失败，请稍后再试。");
        }
      },
    },
    generation_get: {
      description: "查询当前账户已有的异步故事文本生成任务（例如网页端创建的任务）；同步 story_generate 不创建任务。",
      schema: z.object({ taskId: generationTaskId }).strict(),
      handler: async (context, input: { taskId: string }) => {
        const user = context.requireUser();
        const task = requireOwned(
          await getCachedTextGenerationTask(input.taskId),
          "找不到该生成任务，或你无权访问。",
        );
        if (!task.generationPrincipalIds?.length ||
            !canAccessGenerationResource(task, generationPrincipals(user.id))) {
          throw new McpCommandError("找不到该生成任务，或你无权访问。");
        }
        const story = await getCachedStory(task.storyId);
        let status: string = task.status;
        let result = task.result ? presentGenerationResult(task.result) : undefined;
        let error = task.error;
        let retryable = task.retryable;
        if (story) {
          if (story.status === "complete") status = "ready";
          else if (story.status === "partially_failed" || story.pages.some(page => page.imageStatus === "failed")) {
            status = "partially_failed";
          } else if (story.status === "generating_images" && story.pages.length > 0 &&
                     story.pages.every(page => page.imageStatus === "complete" && Boolean(page.imageUrl))) {
            status = "ready";
          } else status = story.status;
          result = presentCachedStory(story);
        } else if (task.status !== "failed" && task.status !== "generating_text") {
          status = "unrecoverable";
          result = undefined;
          error = "故事快照已失效，无法继续恢复，请重新生成。";
          retryable = true;
        }
        if (status === "generating_text" && isStaleTextGenerationTask(task)) {
          status = "unrecoverable";
          result = undefined;
          error = "文本生成任务中断，无法继续恢复，请重新生成。";
          retryable = true;
        }
        return {
          taskId: task.taskId,
          storyId: task.storyId,
          status,
          ...(status === "generating_text" ? { pollAfterMs: 1200 } : {}),
          result,
          error,
          retryable,
        };
      },
    },
    story_board: {
      description: "同步为一篇已保存故事按指定页数（4 的倍数，至少 4 页）生成分镜与封面/尾页画面描述，消耗一次每日额度；不写回故事、不创建 taskId。",
      schema: storyBoardInput,
      handler: async (context, input: { storyId: string; pageCount: number; instruction: string }) => {
        const user = context.requireUser();
        const story = requireOwned(getStoryText(user.id, input.storyId), "没有找到这个故事。");
        const quota = reserveGeneration(user);
        if (!quota.success) throw new McpCommandError(QUOTA_EXHAUSTED_MESSAGE(quota.limit));
        try {
          const board = await generateBoard(
            getTextConnection(),
            {
              title: story.title,
              text: story.text,
              pageCount: input.pageCount,
              instruction: input.instruction,
            },
            AbortSignal.timeout(125_000),
          );
          return {
            mode: "sync",
            status: "complete",
            storyId: story.id,
            storyUpdatedAt: story.updatedAt,
            ...board,
            quota: { limit: quota.limit, remaining: quota.remaining },
          };
        } catch (error) {
          await quota.release().catch(() => undefined);
          throw new McpCommandError(boardFailure(error));
        }
      },
    },
    board_get: {
      description: "查询当前账户某篇故事已有的网页端异步分镜任务；同步 story_board 不创建任务。",
      schema: z.object({ storyId, taskId: z.string().uuid() }).strict(),
      handler: (context, input: { storyId: string; taskId: string }) => {
        const user = context.requireUser();
        const story = requireOwned(getStoryText(user.id, input.storyId), "没有找到这个故事。");
        // The key is entirely server-scoped by the authenticated user and story.
        const task = requireOwned(
          getValue<BoardTask>(`board:${user.id}:${story.id}:${input.taskId}`),
          "找不到该分镜任务。",
        );
        if (task.updatedAt !== story.updatedAt) {
          return { status: "failed", error: "任务已过期或故事已修改，请重新生成分镜。" };
        }
        return task.result;
      },
    },
  },
} satisfies McpToolDefinition;

export const bookTool = {
  name: "book",
  title: "已发布绘本",
  description: "读取当前用户的已发布绘本、调整公开状态、删除绘本，或从绘本复制出可编辑草稿。",
  commands: {
    list: {
      description: "列出绘本摘要，不返回完整页面、版式快照或图片 URL。",
      schema: emptyInput,
      handler: (context) => ({ books: listBooks(context.requireUser().id).map(presentBookSummary) }),
    },
    get: {
      description: "读取绘本文字、页面与角色摘要；页面仅返回 hasImage，不返回图片 URL 或大版式字段。",
      schema: z.object({ id: bookId }).strict(),
      handler: (context, input: { id: string }) => ({
        book: presentBook(requireOwned(getBook(context.requireUser().id, input.id), "没有找到这本绘本。")),
      }),
    },
    set_public: {
      description: "设置绘本是否公开；公开后会允许未登录访客阅读该绘本。",
      schema: z.object({ id: bookId, public: z.boolean() }).strict(),
      handler: (context, input: { id: string; public: boolean }) => ({
        book: presentBookSummary(requireOwned(
          setBookPublic(context.requireUser().id, input.id, input.public),
          "没有找到这本绘本。",
        )),
      }),
    },
    delete: {
      description: `永久删除绘本、公开阅读关联与绘本媒体，不删除其来源草稿。需要 confirmation=${DELETE_BOOK}。`,
      schema: z.object({ id: bookId, confirmation: z.literal(DELETE_BOOK) }).strict(),
      confirmation: DELETE_BOOK,
      handler: async (context, input: { id: string }) => {
        const user = context.requireUser();
        requireOwned(getBook(user.id, input.id), "没有找到这本绘本。");
        await deleteBook(user.id, input.id);
        return { ok: true, id: input.id };
      },
    },
    create_draft: {
      description: "从当前用户的一本已发布绘本复制出新草稿及插画，沿用现有草稿创建和空角色识别服务；仅返回精简草稿内容。",
      schema: z.object({ bookId }).strict(),
      handler: async (context, input: { bookId: string }) => {
        const user = context.requireUser();
        const created = requireOwned(await createDraftFromBook(user.id, input.bookId), "没有找到这本绘本。");
        const draft = await recognizeDraftCharactersIfEmpty(user.id, created);
        const revision = currentRevision(draft);
        return {
          draft: {
            id: draft.id,
            title: draft.title,
            style: draft.style,
            theme: draft.theme,
            summary: draft.summary,
            isbn: draft.isbn,
            revision: revision.revision,
            characters: draft.characters.map(character => ({
              id: character.id,
              name: character.name,
              role: character.role,
              appearance: character.appearance,
              source: character.source,
              familyCharacterId: character.familyCharacterId,
            })),
            pages: revision.pages.map(page => ({
              id: page.id,
              kind: page.kind,
              page: page.page,
              text: page.text,
              description: page.description,
              imageStatus: page.imageStatus,
              hasImage: Boolean(page.imageUrl),
            })),
            createdAt: draft.createdAt,
            updatedAt: draft.updatedAt,
          },
        };
      },
    },
  },
} satisfies McpToolDefinition;

export const characterTool = {
  name: "character",
  title: "预设形象",
  description: "读取、创建或完整保存当前用户的预设形象，并删除形象及其照片和声音；不包含卡通形象生成。",
  commands: {
    list: {
      description: "列出预设形象及照片访问 URL，不返回内部媒体路径或图片字节。",
      schema: emptyInput,
      handler: (context) => ({
        characters: listFamilyCharacters(context.requireUser().id).map(presentCharacter),
      }),
    },
    get: {
      description: "读取一个预设形象及照片访问 URL。",
      schema: z.object({ id: z.string().uuid() }).strict(),
      handler: (context, input: { id: string }) => ({
        character: presentCharacter(requireOwned(
          getFamilyCharacter(context.requireUser().id, input.id),
          "没有找到这个预设形象。",
        )),
      }),
    },
    upsert: {
      description: "创建或保存预设形象。id 省略时由服务端生成；已有形象未提供的可选字段会保留。照片路径仅可引用该形象已有媒体。",
      schema: characterUpsertInput,
      handler: (context, input: z.output<typeof characterUpsertInput>) => {
        const user = context.requireUser();
        const id = input.id ?? newFamilyCharacterId();
        const existing = getFamilyCharacter(user.id, id);
        const character = upsertFamilyCharacter(user.id, {
          id,
          display_name: input.display_name,
          relationship: input.relationship ?? existing?.relationship ?? "",
          group_id: input.group_id === undefined ? existing?.group_id ?? null : input.group_id,
          kind: input.kind,
          description: input.description ?? existing?.description ?? "",
          source_photo_path: input.source_photo_path === undefined
            ? existing?.source_photo_path ?? null
            : input.source_photo_path,
          canonical_photo_path: input.canonical_photo_path === undefined
            ? existing?.canonical_photo_path ?? null
            : input.canonical_photo_path,
          source_crop: input.source_crop === undefined ? existing?.source_crop ?? null : input.source_crop,
          canonical_crop: input.canonical_crop === undefined ? existing?.canonical_crop ?? null : input.canonical_crop,
          cartoonize: input.cartoonize ?? existing?.cartoonize ?? true,
          status: input.status ?? existing?.status ?? "draft",
          sort_order: input.sort_order ?? existing?.sort_order ?? listFamilyCharacters(user.id).length,
        });
        return { created: !existing, character: presentCharacter(character) };
      },
    },
    delete: {
      description: `永久删除预设形象、形象照片及绑定的真人声音。需要 confirmation=${DELETE_CHARACTER}。`,
      schema: z.object({ id: z.string().uuid(), confirmation: z.literal(DELETE_CHARACTER) }).strict(),
      confirmation: DELETE_CHARACTER,
      handler: async (context, input: { id: string }) => {
        const user = context.requireUser();
        requireOwned(getFamilyCharacter(user.id, input.id), "没有找到这个预设形象。");
        await deleteFamilyVoice(user.id, input.id);
        requireOwned(await deleteFamilyCharacter(user.id, input.id), "没有找到这个预设形象。");
        return { ok: true, id: input.id };
      },
    },
  },
} satisfies McpToolDefinition;
