import { z } from "zod";
import { BOOK_INNER_PAGE_MIN } from "@/lib/books/book-model";
import { BOOK_ISBN_MAX_LENGTH, BOOK_SUMMARY_MAX_LENGTH } from "@/lib/book-layout";
import { publishDraft, type PublishDraftTarget } from "@/lib/books/book-publish-store";
import { createWorkspaceId } from "@/lib/content-id";
import type { DraftCharacter } from "@/lib/draft-characters";
import { draftStoryPageTexts, draftStoryText } from "@/lib/draft-cast";
import {
  countInnerPages,
  currentRevision,
  summarizeRevision,
  validBoard,
  withRecognizedCharacters,
  type DraftPage,
} from "@/lib/drafts/draft-model";
import { presentDraft, presentRevision } from "@/lib/drafts/draft-present";
import {
  applyDraftRevisionPatch,
  createDraft,
  deleteDraft,
  DraftStoreError,
  listDrafts,
  listDraftSummaries,
} from "@/lib/drafts/draft-store";
import {
  DraftBoardServiceError,
  generateOwnedDraftBoard,
} from "@/lib/drafts/draft-board-service";
import {
  DraftIllustrationServiceError,
  cancelDraftIllustrationTask,
  enqueueDraftIllustration,
  getDraftIllustrationTask,
} from "@/lib/drafts/draft-illustration-service";
import { recognizeStoryCharacters } from "@/lib/story-character-recognition";
import { recognizeDraftCharactersIfEmpty } from "@/lib/draft-cast";
import { McpCommandError, requireOwned, type McpToolDefinition } from "../types";
import {
  characterRoleSchema,
  draftIdSchema,
  illustrationInputForPage,
  ownedDraft,
  ownedPage,
  pageIdSchema,
  pageTextSchema,
  saveDraftPages,
  updateOwnedDraft,
} from "./draft-helpers";

const DELETE_DRAFT_CONFIRMATION = "DELETE_DRAFT";
const DELETE_PAGE_CONFIRMATION = "DELETE_DRAFT_PAGE";
const DELETE_REVISION_CONFIRMATION = "DELETE_DRAFT_REVISION";
const PUBLISH_CONFIRMATION = "PUBLISH_DRAFT";

const idInput = z.object({ draftId: draftIdSchema }).strict();
const pageInput = z.object({ draftId: draftIdSchema, pageId: pageIdSchema }).strict();
const taskInput = z.object({ taskId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/) }).strict();

const listInput = z.object({
  summaries: z.boolean().default(true),
}).strict();

const createInput = z.object({
  storyId: draftIdSchema.optional(),
  title: z.string().max(4000).optional(),
  innerTexts: z.array(pageTextSchema).min(BOOK_INNER_PAGE_MIN),
  descriptions: z.array(pageTextSchema).optional(),
  coverDescription: pageTextSchema.optional(),
  backDescription: pageTextSchema.optional(),
  coverText: pageTextSchema.optional(),
  backText: pageTextSchema.optional(),
  style: z.string().trim().min(1).max(128).optional(),
  theme: z.string().trim().min(1).max(128).optional(),
  summary: z.string().max(BOOK_SUMMARY_MAX_LENGTH).optional(),
  isbn: z.string().max(BOOK_ISBN_MAX_LENGTH).optional(),
}).strict().superRefine((value, context) => {
  if (value.descriptions && value.descriptions.length !== value.innerTexts.length) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["descriptions"],
      message: "画面描述数量必须与内页数量一致。",
    });
  }
});

const updateInput = z.object({
  draftId: draftIdSchema,
  title: z.string().max(4000).optional(),
  style: z.string().trim().min(1).max(128).optional(),
  theme: z.string().trim().min(1).max(128).optional(),
  summary: z.string().max(BOOK_SUMMARY_MAX_LENGTH).optional(),
  isbn: z.string().max(BOOK_ISBN_MAX_LENGTH).optional(),
  coverStyle: z.record(z.unknown()).nullable().optional(),
  backStyle: z.record(z.unknown()).nullable().optional(),
}).strict().refine(value => [
  value.title, value.style, value.theme, value.summary, value.isbn, value.coverStyle, value.backStyle,
].some(field => field !== undefined), "至少提供一项要修改的草稿设置。");

const addPageInput = z.object({
  draftId: draftIdSchema,
  /** Inner-page position, 1-based. Defaults to immediately before the back cover. */
  page: z.number().int().min(1).optional(),
  text: pageTextSchema.default(""),
  description: pageTextSchema.default(""),
}).strict();

const updatePageInput = z.object({
  draftId: draftIdSchema,
  pageId: pageIdSchema,
  text: pageTextSchema.optional(),
  description: pageTextSchema.optional(),
  characterIds: z.array(pageIdSchema).optional(),
}).strict().refine(value => value.text !== undefined || value.description !== undefined || value.characterIds !== undefined,
  "至少提供 text、description 或 characterIds。");

const movePageInput = z.object({
  draftId: draftIdSchema,
  pageId: pageIdSchema,
  /** Destination inner-page number; cover and back cover cannot move. */
  toPage: z.number().int().min(1),
}).strict();

const deletePageInput = z.object({
  draftId: draftIdSchema,
  pageId: pageIdSchema,
  confirmation: z.literal(DELETE_PAGE_CONFIRMATION),
}).strict();

const revisionInput = z.object({
  draftId: draftIdSchema,
  revision: z.number().int().min(1),
}).strict();

const snapshotInput = z.object({
  draftId: draftIdSchema,
  /** Optional name for the version, e.g. "定稿给奶奶". */
  label: z.string().max(200).optional(),
  /** Pinned versions survive the automatic window. */
  pin: z.boolean().optional(),
}).strict();

const updateRevisionInput = z.object({
  draftId: draftIdSchema,
  revision: z.number().int().min(1),
  /** null clears the name; omitted keeps it. */
  label: z.string().max(200).nullable().optional(),
  pinned: z.boolean().optional(),
}).strict().refine(value => value.label !== undefined || value.pinned !== undefined,
  "至少提供 label 或 pinned。");

const getInput = z.object({
  draftId: draftIdSchema,
  /** true 时附带每个版本的完整页面；默认只给版本摘要，避免撑爆上下文。 */
  includeRevisions: z.boolean().default(false),
}).strict();

const characterInput = z.object({
  /** Omit to create a character; supply an existing id to retain its reference image. */
  id: pageIdSchema.optional(),
  name: z.string().trim().min(1).max(40),
  role: characterRoleSchema,
  appearance: z.string().trim().max(300).optional(),
  familyCharacterId: z.string().uuid().optional(),
}).strict();

const setCharactersInput = z.object({
  draftId: draftIdSchema,
  characters: z.array(characterInput),
}).strict();

const boardInput = z.object({
  draftId: draftIdSchema,
  instruction: z.string().trim().max(1000).default(""),
}).strict();

const publishInput = z.object({
  draftId: draftIdSchema,
  mode: z.enum(["auto", "new", "replace"]).default("auto"),
  bookId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional(),
  confirmation: z.literal(PUBLISH_CONFIRMATION),
}).strict().superRefine((value, context) => {
  if (value.mode === "replace" && !value.bookId) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["bookId"], message: "replace 模式必须提供 bookId。" });
  }
  if (value.mode !== "replace" && value.bookId) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["bookId"], message: "只有 replace 模式可以提供 bookId。" });
  }
});

function rethrowServiceError(error: unknown): never {
  if (error instanceof DraftIllustrationServiceError || error instanceof DraftBoardServiceError) {
    throw new McpCommandError(error.message);
  }
  throw error;
}

function createOwnedDraft(userId: string, input: Omit<z.infer<typeof createInput>, "style">) {
  try {
    return requireOwned(
      createDraft(userId, input),
      "没有找到对应故事，或你无权访问。",
    );
  } catch (error) {
    if (error instanceof DraftStoreError) throw new McpCommandError(error.message);
    throw error;
  }
}

export const draftTool: McpToolDefinition = {
  name: "draft",
  title: "绘本草稿",
  description: "管理自己的绘本草稿、页面、角色、修订、AI 分镜与插画任务，并发布为绘本。",
  commands: {
    list: {
      description: "列出自己的草稿；默认返回摘要，summaries=false 时返回完整草稿。",
      schema: listInput,
      handler: ({ requireUser }, input: z.infer<typeof listInput>) => {
        const user = requireUser();
        return {
          drafts: input.summaries
            ? listDraftSummaries(user.id)
            : listDrafts(user.id).map(presentDraft),
        };
      },
    },
    get: {
      description: "读取一份自己拥有的完整草稿；默认只返回版本摘要，includeRevisions=true 才附带每个版本的页面。",
      schema: getInput,
      handler: ({ requireUser }, input: z.infer<typeof getInput>) => {
        const user = requireUser();
        const draft = ownedDraft(user.id, input.draftId);
        return input.includeRevisions
          ? { draft: presentDraft(draft), revisions: draft.revisions }
          : { draft: presentDraft(draft) };
      },
    },
    create: {
      description: "从内页正文创建草稿；可关联自己的 storyId，并设置标题、画风、版式等信息。",
      schema: createInput,
      handler: async ({ requireUser }, input: z.infer<typeof createInput>) => {
        const user = requireUser();
        const { style, ...create } = input;
        let draft = createOwnedDraft(user.id, create);
        if (style !== undefined) draft = updateOwnedDraft(user.id, draft.id, { style });
        draft = await recognizeDraftCharactersIfEmpty(user.id, draft);
        return { draft: presentDraft(draft) };
      },
    },
    update: {
      description: "修改草稿标题、画风、版式、封面简介、ISBN 或封面/封底样式，不直接接受页面图片字段。",
      schema: updateInput,
      handler: ({ requireUser }, input: z.infer<typeof updateInput>) => {
        const user = requireUser();
        const { draftId, ...patch } = input;
        return { draft: presentDraft(updateOwnedDraft(user.id, draftId, patch)) };
      },
    },
    delete: {
      description: `永久删除一份草稿；需要 confirmation="${DELETE_DRAFT_CONFIRMATION}"。`,
      schema: z.object({
        draftId: draftIdSchema,
        confirmation: z.literal(DELETE_DRAFT_CONFIRMATION),
      }).strict(),
      confirmation: DELETE_DRAFT_CONFIRMATION,
      handler: ({ requireUser }, input: { draftId: string }) => {
        const user = requireUser();
        ownedDraft(user.id, input.draftId);
        if (!deleteDraft(user.id, input.draftId)) throw new McpCommandError("草稿删除失败，请重试。");
        return { ok: true, draftId: input.draftId };
      },
    },
    add_page: {
      description: "新增一张空白内页；page 为 1 起始的内页插入位置，默认追加到封底前。",
      schema: addPageInput,
      handler: ({ requireUser }, input: z.infer<typeof addPageInput>) => {
        const user = requireUser();
        const draft = ownedDraft(user.id, input.draftId);
        const pageCount = countInnerPages(draft.pages);
        const insertAt = input.page ?? pageCount + 1;
        if (insertAt > pageCount + 1) {
          throw new McpCommandError(`插入位置必须在 1 至 ${pageCount + 1} 之间。`);
        }
        const page: DraftPage = {
          id: createWorkspaceId("page"),
          kind: "inner",
          page: insertAt,
          text: input.text,
          description: input.description,
          characterIds: [],
          imageStatus: "empty",
        };
        const pages = [...draft.pages];
        pages.splice(insertAt, 0, page);
        return { draft: presentDraft(saveDraftPages(user.id, draft, pages)) };
      },
    },
    update_page: {
      description: "按 pageId 修改一页的正文、画面描述或本页角色选择，保留服务端管理的图片状态与 URL。",
      schema: updatePageInput,
      handler: ({ requireUser }, input: z.infer<typeof updatePageInput>) => {
        const user = requireUser();
        const draft = ownedDraft(user.id, input.draftId);
        const target = ownedPage(draft, input.pageId);
        if (input.characterIds?.some(id => !draft.characters.some(character => character.id === id))) {
          throw new McpCommandError("角色选择中包含草稿里不存在的角色。");
        }
        const pages = draft.pages.map(page => page.id === target.id ? {
          ...page,
          ...(input.text !== undefined ? { text: input.text } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.characterIds !== undefined ? { characterIds: input.characterIds } : {}),
        } : page);
        return { draft: presentDraft(saveDraftPages(user.id, draft, pages)) };
      },
    },
    move_page: {
      description: "把一张内页移动到另一个内页页码，并重新连续编号；相关旧生成任务会按现有规则退休。",
      schema: movePageInput,
      handler: ({ requireUser }, input: z.infer<typeof movePageInput>) => {
        const user = requireUser();
        const draft = ownedDraft(user.id, input.draftId);
        const target = ownedPage(draft, input.pageId);
        if (target.kind !== "inner") throw new McpCommandError("只能移动内页。");
        const pageCount = countInnerPages(draft.pages);
        if (input.toPage > pageCount) {
          throw new McpCommandError(`目标页码必须在 1 至 ${pageCount} 之间。`);
        }
        const pages = [...draft.pages];
        const from = pages.findIndex(page => page.id === target.id);
        const [moved] = pages.splice(from, 1);
        pages.splice(input.toPage, 0, moved);
        return { draft: presentDraft(saveDraftPages(user.id, draft, pages)) };
      },
    },
    delete_page: {
      description: `删除一张内页并重新编号；需要 confirmation="${DELETE_PAGE_CONFIRMATION}"。`,
      schema: deletePageInput,
      confirmation: DELETE_PAGE_CONFIRMATION,
      handler: ({ requireUser }, input: z.infer<typeof deletePageInput>) => {
        const user = requireUser();
        const draft = ownedDraft(user.id, input.draftId);
        const target = ownedPage(draft, input.pageId);
        if (target.kind !== "inner") throw new McpCommandError("封面和封底不能删除。");
        const pageCount = countInnerPages(draft.pages);
        if (pageCount <= BOOK_INNER_PAGE_MIN) {
          throw new McpCommandError(`绘本至少保留 ${BOOK_INNER_PAGE_MIN} 张内页。`);
        }
        return {
          draft: presentDraft(saveDraftPages(
            user.id,
            draft,
            draft.pages.filter(page => page.id !== target.id),
          )),
        };
      },
    },
    list_revisions: {
      description: "列出版本历史摘要（版本号、时间、名称、钉住、内页数、文字预览），不含页面正文；需要正文用 get_revision。",
      schema: idInput,
      handler: ({ requireUser }, input: z.infer<typeof idInput>) => {
        const user = requireUser();
        const draft = ownedDraft(user.id, input.draftId);
        return { draftId: draft.id, current: currentRevision(draft).revision, revisions: draft.revisions.map(summarizeRevision) };
      },
    },
    get_revision: {
      description: "读取某一个历史版本的版面设置与页面正文（不含插画）。",
      schema: revisionInput,
      handler: ({ requireUser }, input: z.infer<typeof revisionInput>) => {
        const user = requireUser();
        const draft = ownedDraft(user.id, input.draftId);
        const revision = draft.revisions.find(item => item.revision === input.revision);
        if (!revision) throw new McpCommandError("没有找到这个版本。");
        return { revision: presentRevision(revision) };
      },
    },
    snapshot: {
      description: "把当前内容保存为新的版本，可附带名称（label）或钉住（pin）；内容与最新版本一致时复用而不新增，返回 created 表示是否真的建了新版本。",
      schema: snapshotInput,
      handler: ({ requireUser }, input: z.infer<typeof snapshotInput>) => {
        const user = requireUser();
        const result = applyDraftRevisionPatch(user.id, input.draftId, {
          action: "snapshot",
          ...(input.label === undefined ? {} : { label: input.label }),
          ...(input.pin === undefined ? {} : { pin: input.pin }),
        });
        if (!result) throw new McpCommandError("没有找到这份草稿，或你无权访问。");
        const revision = currentRevision(result.draft);
        return {
          revision: result.revision,
          created: result.created,
          ...(revision.label ? { label: revision.label } : {}),
          pinned: revision.pinned,
          ...(result.created ? {} : { duplicateOf: result.revision }),
        };
      },
    },
    update_revision: {
      description: "给某个版本命名或钉住/取消钉住；钉住版本不占自动版本名额，上限由服务端限制。",
      schema: updateRevisionInput,
      handler: ({ requireUser }, input: z.infer<typeof updateRevisionInput>) => {
        const user = requireUser();
        const result = applyDraftRevisionPatch(user.id, input.draftId, {
          action: "rename",
          revision: input.revision,
          ...(input.label === undefined ? {} : { label: input.label }),
          ...(input.pinned === undefined ? {} : { pinned: input.pinned }),
        });
        if (!result) throw new McpCommandError("没有找到这份草稿，或你无权访问。");
        const draft = presentDraft(result.draft);
        return { revision: result.revision, revisions: draft.revisions };
      },
    },
    delete_revision: {
      description: `删除一个历史版本（当前版本不能删除）；需要 confirmation="${DELETE_REVISION_CONFIRMATION}"。`,
      schema: z.object({
        draftId: draftIdSchema,
        revision: z.number().int().min(1),
        confirmation: z.literal(DELETE_REVISION_CONFIRMATION),
      }).strict(),
      confirmation: DELETE_REVISION_CONFIRMATION,
      handler: ({ requireUser }, input: { draftId: string; revision: number }) => {
        const user = requireUser();
        const result = applyDraftRevisionPatch(user.id, input.draftId, { action: "delete", revision: input.revision });
        if (!result) throw new McpCommandError("没有找到这份草稿，或你无权访问。");
        return { deleted: input.revision, revisions: presentDraft(result.draft).revisions };
      },
    },
    restore: {
      description: "把指定版本复制为新的当前版本：版面样式与页面文字会回滚，插画保持当前不变。",
      schema: revisionInput,
      handler: ({ requireUser }, input: z.infer<typeof revisionInput>) => {
        const user = requireUser();
        const result = applyDraftRevisionPatch(user.id, input.draftId, { action: "restore", revision: input.revision });
        if (!result) throw new McpCommandError("没有找到这份草稿，或你无权访问。");
        return { draft: presentDraft(result.draft), revision: result.revision };
      },
    },
    set_characters: {
      description: "替换草稿角色清单；已有角色传 id 可保留参考图，不接受客户端上传任意参考路径。",
      schema: setCharactersInput,
      handler: ({ requireUser }, input: z.infer<typeof setCharactersInput>) => {
        const user = requireUser();
        const draft = ownedDraft(user.id, input.draftId);
        const existingById = new Map(draft.characters.map(character => [character.id, character]));
        const seenIds = new Set<string>();
        const characters: DraftCharacter[] = input.characters.map(character => {
          if (character.id && seenIds.has(character.id)) throw new McpCommandError("角色 id 不能重复。");
          if (character.id) seenIds.add(character.id);
          const existing = character.id ? existingById.get(character.id) : undefined;
          if (character.id && !existing) throw new McpCommandError("没有找到要修改的角色，请刷新草稿。");
          const sameFamily = existing?.familyCharacterId === character.familyCharacterId;
          return {
            id: existing?.id ?? createWorkspaceId("char"),
            name: character.name,
            ...(existing?.recognizedName || existing?.source === "story"
              ? { recognizedName: existing.recognizedName ?? existing.name }
              : {}),
            role: character.role,
            ...(character.appearance ? { appearance: character.appearance } : {}),
            ...(character.familyCharacterId ? { familyCharacterId: character.familyCharacterId } : {}),
            ...(existing?.referenceImage && sameFamily ? { referenceImage: existing.referenceImage } : {}),
            source: character.familyCharacterId
              ? "library"
              : existing?.source === "story" ? "story" : "manual",
          };
        });
        return {
          draft: presentDraft(updateOwnedDraft(user.id, draft.id, { characters })),
        };
      },
    },
    recognize_characters: {
      description: "从当前内页正文重新识别角色及出场页，保留手动角色、改名和参考图。",
      schema: idInput,
      handler: async ({ requireUser }, input: z.infer<typeof idInput>) => {
        const user = requireUser();
        const draft = ownedDraft(user.id, input.draftId);
        const storyText = draftStoryText(draft);
        if (!storyText) throw new McpCommandError("内页正文为空，无法识别角色。");
        const recognized = await recognizeStoryCharacters(storyText, {
          pageTexts: draftStoryPageTexts(draft),
        });
        // Re-read after the AI call so recognition reconciles with the latest cast.
        const latest = ownedDraft(user.id, input.draftId);
        const next = withRecognizedCharacters(latest, recognized);
        return {
          draft: presentDraft(updateOwnedDraft(user.id, latest.id, {
            characters: next.characters,
            pages: next.pages,
          })),
        };
      },
    },
    generate_board: {
      description: "同步生成整本分镜并合并到当前页；保留页 id 和已有图片，不创建伪异步任务。",
      schema: boardInput,
      handler: async ({ requireUser }, input: z.infer<typeof boardInput>) => {
        const user = requireUser();
        try {
          const generated = requireOwned(
            await generateOwnedDraftBoard(user.id, input.draftId, input.instruction),
            "没有找到这份草稿，或你无权访问。",
          );
          if (!validBoard(generated.board, countInnerPages(generated.draft.pages))) {
            throw new McpCommandError("AI 返回的分镜或画面描述不完整，原草稿未修改。");
          }
          const sourcePages = generated.draft.pages;
          const latest = ownedDraft(user.id, input.draftId);
          const signature = (pages: DraftPage[]) => pages.map(page => page.id).join("|");
          if (signature(sourcePages) !== signature(latest.pages)) {
            throw new McpCommandError("生成期间页面已变化，分镜结果未应用。");
          }
          const pages = sourcePages.map((page, index): DraftPage => {
            if (page.kind === "cover") return { ...page, description: generated.board.coverDescription };
            if (page.kind === "back") return { ...page, description: generated.board.backDescription };
            return {
              ...page,
              text: generated.board.pages[index - 1],
              description: generated.board.descriptions[index - 1],
            };
          });
          return {
            board: generated.board,
            draft: presentDraft(saveDraftPages(user.id, latest, pages)),
          };
        } catch (error) {
          rethrowServiceError(error);
        }
      },
    },
    generate_illustration: {
      description: "按 pageId 创建或加入后台插画任务；立即返回 taskId 和 pending，不伪造同步图片结果。",
      schema: pageInput,
      handler: async ({ requireUser }, input: z.infer<typeof pageInput>) => {
        const user = requireUser();
        const draft = ownedDraft(user.id, input.draftId);
        const page = ownedPage(draft, input.pageId);
        try {
          return await enqueueDraftIllustration(user, illustrationInputForPage(draft, page));
        } catch (error) {
          rethrowServiceError(error);
        }
      },
    },
    get_task: {
      description: "查询自己拥有的插画任务；完成时返回服务端当前页面。",
      schema: taskInput,
      handler: ({ requireUser }, input: z.infer<typeof taskInput>) => {
        const user = requireUser();
        try {
          return { taskId: input.taskId, ...getDraftIllustrationTask(user.id, input.taskId) };
        } catch (error) {
          rethrowServiceError(error);
        }
      },
    },
    cancel_task: {
      description: "取消自己拥有且仍在 queued/running 的插画任务，并解除该页的图片任务占用。",
      schema: taskInput,
      handler: ({ requireUser }, input: z.infer<typeof taskInput>) => {
        const user = requireUser();
        try {
          return cancelDraftIllustrationTask(user.id, input.taskId);
        } catch (error) {
          rethrowServiceError(error);
        }
      },
    },
    publish: {
      description: `发布完整草稿；auto/new/replace 均需 confirmation="${PUBLISH_CONFIRMATION}"，replace 还需 bookId。`,
      schema: publishInput,
      confirmation: PUBLISH_CONFIRMATION,
      handler: async ({ requireUser }, input: z.infer<typeof publishInput>) => {
        const user = requireUser();
        ownedDraft(user.id, input.draftId);
        const target: PublishDraftTarget = input.mode === "replace"
          ? { mode: "replace", bookId: input.bookId! }
          : { mode: input.mode };
        const book = await publishDraft(user.id, input.draftId, target);
        return { book };
      },
    },
  },
};
