import "server-only";

import { bookAssetName, isSequentialBookPages, type PublishedBookCharacter, type PublishedBookPage } from "@/lib/books/book-model";
import { createWorkspaceId } from "@/lib/content-id";
import { cancelAiTask, listActiveAiTasks } from "@/lib/ai-tasks/ai-task-store";
import { illustrationPageContent, sameIllustrationText } from "@/lib/draft-illustration-task";
import { getDatabase, nowIso, withTransaction } from "@/lib/db/sqlite";
import {
  CHARACTER_REFERENCE_BUCKET,
  DRAFT_CHARACTER_ROLE_LABELS,
  isValidCharacterReference,
  type DraftCharacter,
  type DraftCharacterReference,
} from "@/lib/draft-characters";
import {
  buildMediaUrl,
  readMediaObject,
  removeMediaDirectory,
  removeMediaObjects,
  writeMediaObject,
} from "@/lib/media/media-store";
import {
  BOOK_ISBN_MAX_LENGTH,
  BOOK_SUMMARY_MAX_LENGTH,
  BOOK_ELEMENT_POSITION_MAX,
  BOOK_ELEMENT_POSITION_MIN,
  BOOK_ELEMENT_TEXT_LIMITS,
  BOOK_FONT_SIZE_LIMITS,
  BOOK_LABEL_MAX_LENGTH,
  DEFAULT_BOOK_THEME_ID,
  bookElementSizeLimits,
  isBookFontId,
  isBookPageElementId,
  isBookThemeFont,
  isValidBookColor,
  normalizeBookIsbn,
  normalizeBookPageStyleOverrides,
  normalizeBookSummary,
  type BookPageStyleOverrides,
  type BookThemeId,
} from "@/lib/book-layout";
import {
  hasBookLayoutPreset,
  hasStylePreset,
  resolveBookLayoutPresetId,
  resolveStylePresetId,
} from "@/lib/book-style-presets";
import {
  applyDraftPages, createDraftRecord, createDraftSnapshot, currentRevision,
  DRAFT_PINNED_REVISION_LIMIT, DRAFT_REVISION_LABEL_MAX_LENGTH,
  freezeRevisionPages, renameDraftRecord,
  restoreDraftRevision as restoreRevisionInModel,
  type DraftPage, type DraftRevision, type DraftRevisionPage,
  type RevisionMeta, type SceneDescriptions, type StoryDraft,
} from "./draft-model";

const DRAFT_IMAGE_BUCKET = "drafts";
const DRAFT_IMAGE_URL = /^\/api\/media\/drafts\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\.webp$/;
const REPLACED_PAGE_TASK_ERROR = "草稿页面已被替换，本次生成已取消。";
const EDITED_PAGE_TASK_ERROR = "这一页的内容已修改，本次生成已取消。";

/**
 * Cancels the illustration attempts whose page is gone, moved, or whose text
 * and description changed after the attempt started. An attempt started from
 * the content that is being saved stays alive, so an autosave that lands just
 * after the request cannot kill the picture the user just asked for.
 * Returns the pages that lost their attempt so the caller can mark them.
 */
function retireStalePageTasks(draft: StoryDraft) {
  const pages = new Map(currentRevision(draft).pages.map(page => [page.id, page]));
  const retired = new Set<string>();
  for (const task of listActiveAiTasks(draft.id)) {
    if (task.kind !== "draft_illustration" || !task.pageId) continue;
    const page = pages.get(task.pageId);
    const started = illustrationPageContent(task.payload);
    if (!started) {
      cancelAiTask(task.id, REPLACED_PAGE_TASK_ERROR);
      if (page) retired.add(page.id);
      continue;
    }
    if (!page) {
      cancelAiTask(task.id, REPLACED_PAGE_TASK_ERROR);
      continue;
    }
    if (started.page !== page.page || started.pageKind !== page.kind ||
      !sameIllustrationText(started.text, page.text) ||
      !sameIllustrationText(started.description, page.description)) {
      cancelAiTask(task.id, EDITED_PAGE_TASK_ERROR);
      retired.add(page.id);
    }
  }
  return retired;
}

export type CreateDraftInput = Partial<SceneDescriptions> & {
  storyId?: string;
  title?: string;
  innerTexts: string[];
  coverText?: string;
  backText?: string;
  theme?: BookThemeId;
  summary?: string;
  isbn?: string;
};

export type UpdateDraftInput = Partial<Pick<StoryDraft, "title" | "style" | "theme" | "summary" | "isbn" | "characters">> & {
  /** `null` clears the override so the cover falls back to the global values. */
  coverStyle?: BookPageStyleOverrides | null;
  backStyle?: BookPageStyleOverrides | null;
  pages?: DraftPage[];
  pageTexts?: Pick<DraftPage, "id" | "text" | "description" | "characterIds">[];
};

export type RevisionMetadataInput = {
  /** Empty or whitespace-only labels clear back to the default version name. */
  label?: string;
  pinned?: boolean;
};

export class DraftStoreError extends Error {
  readonly code = "DRAFT_INPUT_INVALID";
}

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new DraftStoreError(message);
}

function validText(value: unknown, limit = 4000): value is string {
  return typeof value === "string" && value.length <= limit;
}

function validId(value: unknown): value is string {
  return validText(value, 128) && /^[a-zA-Z0-9_-]+$/.test(value);
}

function validatePages(pages: DraftPage[]) {
  check(Array.isArray(pages) &&
    pages.every((p, index) => p && p.page === index && validId(p.id) &&
      validText(p.text) && validText(p.description) &&
      (p.characterIds === undefined || (Array.isArray(p.characterIds) &&
        p.characterIds.every(validId) &&
        new Set(p.characterIds).size === p.characterIds.length)) &&
      ["empty", "pending", "complete", "failed"].includes(p.imageStatus) &&
      (p.imageStatus !== "complete" || p.imageUrl) &&
      (p.imageUrl === undefined || (validText(p.imageUrl, 24 * 1024 * 1024) &&
        (/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/i.test(p.imageUrl) ||
          DRAFT_IMAGE_URL.test(p.imageUrl)))) &&
      (p.imageJobId === undefined || validText(p.imageJobId, 64)) &&
      (p.imageStartedAt === undefined || validText(p.imageStartedAt, 40)) &&
      (p.imageError === undefined || validText(p.imageError, 200))) &&
    new Set(pages.map(p => p.id)).size === pages.length && isSequentialBookPages(pages),
    "草稿页序、内容或插画无效。",
  );
}

function validateCharacters(characters: DraftCharacter[]) {
  check(Array.isArray(characters) &&
    characters.every(c => c && validId(c.id) && validText(c.name, 40) && c.name.trim() &&
      typeof c.role === "string" && Object.prototype.hasOwnProperty.call(DRAFT_CHARACTER_ROLE_LABELS, c.role) &&
      ["manual", "story", "library"].includes(c.source) &&
      (c.appearance === undefined || validText(c.appearance, 300)) &&
      (c.recognizedName === undefined || (validText(c.recognizedName, 40) && c.recognizedName.trim())) &&
      (c.familyCharacterId === undefined || validId(c.familyCharacterId)) &&
      (c.referenceImage === undefined || isValidCharacterReference(c.referenceImage))) &&
    new Set(characters.map(c => c.id)).size === characters.length, "草稿角色无效。",
  );
}

/**
 * Strict client-facing validation of one cover/back-cover style. Empty values
 * are dropped by the normalizer, which is what makes an unset field fall back
 * to the global label/preset instead of rendering nothing.
 */
function pageStyleOverrides(value: unknown, name: string): BookPageStyleOverrides | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "object" || Array.isArray(value)) throw new DraftStoreError(`${name}无效。`);
  const raw = value as Record<string, unknown>;
  for (const key of ["text", "note"] as const) {
    check(raw[key] === undefined || (typeof raw[key] === "string" && raw[key].length <= BOOK_LABEL_MAX_LENGTH),
      `${name}文字不能超过 ${BOOK_LABEL_MAX_LENGTH} 字。`);
  }
  for (const key of ["paper", "ink", "accent"] as const) {
    check(raw[key] === undefined || isValidBookColor(raw[key]), `${name}颜色必须是 #rgb 或 #rrggbb。`);
  }
  check(raw.font === undefined || isBookThemeFont(raw.font), `${name}字体无效。`);
  if (raw.sizes !== undefined) {
    check(raw.sizes !== null && typeof raw.sizes === "object" && !Array.isArray(raw.sizes), `${name}字号无效。`);
    for (const [key, size] of Object.entries(raw.sizes as Record<string, unknown>)) {
      const limits = BOOK_FONT_SIZE_LIMITS[key as keyof typeof BOOK_FONT_SIZE_LIMITS];
      check(!!limits && typeof size === "number" && Number.isFinite(size) && size >= limits.min && size <= limits.max,
        `${name}字号无效。`);
    }
  }
  if (raw.elements !== undefined) {
    check(raw.elements !== null && typeof raw.elements === "object" && !Array.isArray(raw.elements),
      `${name}元素样式无效。`);
    for (const [id, entry] of Object.entries(raw.elements as Record<string, unknown>)) {
      check(isBookPageElementId(id), `${name}包含未知元素。`);
      check(!!entry && typeof entry === "object" && !Array.isArray(entry), `${name}元素样式无效。`);
      const item = entry as Record<string, unknown>;
      check(item.text === undefined ||
        (typeof item.text === "string" && item.text.length <= BOOK_ELEMENT_TEXT_LIMITS[id]),
      `${name}文字不能超过 ${BOOK_ELEMENT_TEXT_LIMITS[id]} 字。`);
      const limits = bookElementSizeLimits(id);
      check(item.size === undefined ||
        (typeof item.size === "number" && Number.isFinite(item.size) &&
          item.size >= limits.min && item.size <= limits.max), `${name}字号无效。`);
      check(item.color === undefined || isValidBookColor(item.color), `${name}颜色必须是 #rgb 或 #rrggbb。`);
      for (const position of ["x", "y"] as const) {
        check(item[position] === undefined ||
          (typeof item[position] === "number" && Number.isFinite(item[position]) &&
            item[position] >= BOOK_ELEMENT_POSITION_MIN && item[position] <= BOOK_ELEMENT_POSITION_MAX),
        `${name}位置必须是 ${BOOK_ELEMENT_POSITION_MIN}-${BOOK_ELEMENT_POSITION_MAX} 的百分比。`);
      }
      check(item.font === undefined || isBookThemeFont(item.font), `${name}字体的衬线/无衬线类型无效。`);
      check(item.fontId === undefined || item.fontId === "" || isBookFontId(item.fontId), `${name}字体标识无效。`);
    }
  }
  return normalizeBookPageStyleOverrides(raw) ?? undefined;
}

function storedPageStyle(value: string | null) {
  if (!value) return undefined;
  try {
    return normalizeBookPageStyleOverrides(JSON.parse(value)) ?? undefined;
  } catch {
    // Corrupted override JSON falls back to the global values.
    return undefined;
  }
}

function serializePageStyle(value: BookPageStyleOverrides | undefined) {
  return value ? JSON.stringify(value) : null;
}

type DraftRow = Pick<StoryDraft, "id" | "title" | "style" | "theme" | "summary" | "isbn" | "createdAt" | "updatedAt"> & {
  characters: string;
  coverStyle: string | null;
  backStyle: string | null;
};
const selectDraft = `SELECT id, title, style, theme, summary, isbn, characters, cover_style AS coverStyle,
                     back_style AS backStyle, created_at AS createdAt, updated_at AS updatedAt
                     FROM drafts WHERE user_id = ?`;

type RevisionRow = {
  revision: number;
  createdAt: string;
  pageCount: number;
  pages: string;
  meta: string | null;
  label: string | null;
  pinned: number;
  contentHash: string | null;
};

type LivePageRow = {
  page: number;
  id: string;
  kind: DraftPage["kind"];
  text: string;
  description: string;
  characterIds: string | null;
  imageUrl: string | null;
  imageStatus: DraftPage["imageStatus"];
  imageJobId: string | null;
  imageStartedAt: string | null;
  imageError: string | null;
};

function parseRevisionPages(serialized: string): DraftRevisionPage[] {
  // Older snapshots contain illustration fields; stripping here also makes the
  // read path safe before the idempotent startup cleanup has run.
  return freezeRevisionPages(JSON.parse(serialized) as DraftPage[]);
}

function hydrate(row: DraftRow): StoryDraft {
  const db = getDatabase();
  const revisionRows = db.prepare(`SELECT revision, created_at AS createdAt, page_count AS pageCount,
    pages_snapshot AS pages, meta_snapshot AS meta, label, pinned, content_hash AS contentHash
    FROM draft_revisions WHERE draft_id = ? ORDER BY revision`).all(row.id) as RevisionRow[];
  const revisions: DraftRevision[] = revisionRows.map(revision => ({
    revision: revision.revision,
    createdAt: revision.createdAt,
    pageCount: revision.pageCount,
    ...(revision.label ? { label: revision.label } : {}),
    pinned: Boolean(revision.pinned),
    ...(revision.contentHash ? { contentHash: revision.contentHash } : {}),
    ...(revision.meta ? { meta: JSON.parse(revision.meta) as RevisionMeta } : {}),
    pages: parseRevisionPages(revision.pages),
  }));
  const liveRows = db.prepare(`SELECT page, id, kind, text, description,
    character_ids AS characterIds, image_url AS imageUrl, image_status AS imageStatus,
    image_job_id AS imageJobId, image_started_at AS imageStartedAt, image_error AS imageError
    FROM draft_pages WHERE draft_id = ? ORDER BY page`).all(row.id) as LivePageRow[];
  const fallback = revisions[revisions.length - 1]?.pages ?? [];
  const pages: DraftPage[] = liveRows.length ? liveRows.map((page, index) => ({
    id: page.id,
    kind: page.kind,
    page: page.page,
    text: page.text,
    description: page.description,
    ...(page.characterIds !== null
      ? { characterIds: JSON.parse(page.characterIds) as string[] }
      : fallback[index]?.characterIds !== undefined
        ? { characterIds: [...fallback[index].characterIds!] }
        : {}),
    ...(page.imageUrl !== null ? { imageUrl: page.imageUrl } : {}),
    imageStatus: page.imageStatus,
    ...(page.imageJobId !== null ? { imageJobId: page.imageJobId } : {}),
    ...(page.imageStartedAt !== null ? { imageStartedAt: page.imageStartedAt } : {}),
    ...(page.imageError !== null ? { imageError: page.imageError } : {}),
  })) : fallback.map(page => ({ ...page, imageStatus: "empty" as const }));
  const coverStyle = storedPageStyle(row.coverStyle);
  const backStyle = storedPageStyle(row.backStyle);
  return {
    id: row.id,
    title: row.title,
    style: row.style,
    theme: row.theme || DEFAULT_BOOK_THEME_ID,
    summary: normalizeBookSummary(row.summary),
    isbn: normalizeBookIsbn(row.isbn),
    ...(coverStyle ? { coverStyle } : {}),
    ...(backStyle ? { backStyle } : {}),
    characters: JSON.parse(row.characters),
    pages,
    revisions,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function listDraftSummaries(userId: string) {
  const rows = getDatabase().prepare(`SELECT d.id, d.title, d.updated_at AS updatedAt,
    COUNT(*) - 2 AS pageCount, SUM(p.image_status = 'complete') AS completePages,
    EXISTS(SELECT 1 FROM books b WHERE b.user_id = d.user_id AND b.draft_id = d.id) AS published
    FROM drafts d JOIN draft_pages p ON p.draft_id = d.id
    WHERE d.user_id = ? GROUP BY d.id ORDER BY d.updated_at DESC, d.id`).all(userId) as
    Array<{ id: string; title: string; updatedAt: string; pageCount: number; completePages: number; published: number }>;
  return rows.map(row => ({ ...row, published: Boolean(row.published) }));
}

export function listDrafts(userId: string) {
  const rows = getDatabase().prepare(`${selectDraft} ORDER BY updated_at DESC, id`).all(userId) as DraftRow[];
  return rows.map(hydrate);
}

export function getDraft(userId: string, id: string) {
  const row = getDatabase().prepare(`${selectDraft} AND id = ?`).get(userId, id) as DraftRow | undefined;
  return row ? hydrate(row) : null;
}

/** Autosave writes only the live table; frozen revision rows are never updated. */
function writeCurrentPages(draft: StoryDraft) {
  const db = getDatabase();
  db.prepare("DELETE FROM draft_pages WHERE draft_id = ?").run(draft.id);
  const insertPage = db.prepare(`INSERT INTO draft_pages
    (draft_id, page, id, kind, text, description, character_ids, image_url, image_status,
     image_job_id, image_started_at, image_error)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const page of draft.pages) {
    insertPage.run(draft.id, page.page, page.id, page.kind, page.text, page.description,
      page.characterIds === undefined ? null : JSON.stringify(page.characterIds),
      page.imageUrl ?? null, page.imageStatus, page.imageJobId ?? null,
      page.imageStartedAt ?? null, page.imageError ?? null);
  }
}

function insertRevision(draftId: string, revision: DraftRevision) {
  getDatabase().prepare(`INSERT INTO draft_revisions
    (draft_id, revision, created_at, page_count, pages_snapshot, meta_snapshot, label, pinned, content_hash)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(draftId, revision.revision, revision.createdAt, revision.pageCount,
      JSON.stringify(revision.pages), revision.meta ? JSON.stringify(revision.meta) : null,
      revision.label ?? null, revision.pinned ? 1 : 0, revision.contentHash ?? null);
}

function pruneRevisions(draft: StoryDraft) {
  const kept = draft.revisions.map(revision => revision.revision);
  if (!kept.length) return;
  getDatabase().prepare(`DELETE FROM draft_revisions WHERE draft_id = ?
    AND revision NOT IN (${kept.map(() => "?").join(",")})`).run(draft.id, ...kept);
}

function insertDraft(userId: string, draft: StoryDraft, storyId?: string) {
  getDatabase().prepare(`INSERT INTO drafts (id, user_id, story_id, title, style, theme, summary, isbn,
    cover_style, back_style, characters, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(draft.id, userId, storyId ?? null, draft.title, draft.style,
      draft.theme, draft.summary, draft.isbn, serializePageStyle(draft.coverStyle), serializePageStyle(draft.backStyle),
      JSON.stringify(draft.characters), draft.createdAt, draft.updatedAt);
  writeCurrentPages(draft);
  for (const revision of draft.revisions) insertRevision(draft.id, revision);
  return draft;
}

/**
 * Reference images live one file per character under `<userId>/<draftId>/`.
 * A character that leaves the cast (removed here, or dropped by re-recognition)
 * takes its image with it; replacing or clearing the image of a character that
 * stays is handled by the reference-image route itself, so a lagging autosave
 * can never delete a freshly uploaded file.
 */
function retiredCharacterReferencePaths(
  userId: string,
  draftId: string,
  before: DraftCharacter[],
  after: DraftCharacter[],
) {
  const prefix = `${userId}/${draftId}/`;
  const keptIds = new Set(after.map((character) => character.id));
  const keptPaths = new Set(
    after
      .map((character) => character.referenceImage?.path)
      .filter((path): path is string => Boolean(path)),
  );
  const retired = before
    .filter((character) => !keptIds.has(character.id))
    .map((character) => character.referenceImage)
    .filter((reference): reference is DraftCharacterReference => Boolean(reference))
    .filter((reference) =>
      reference.bucket === CHARACTER_REFERENCE_BUCKET &&
      reference.path.startsWith(prefix) &&
      !keptPaths.has(reference.path),
    )
    .map((reference) => reference.path);
  return Array.from(new Set(retired));
}

export function createDraft(userId: string, input: CreateDraftInput) {
  check(input && Array.isArray(input.innerTexts) && input.innerTexts.length >= 1 &&
    input.innerTexts.every(t => validText(t)) &&
    [input.title, input.coverText, input.backText, input.coverDescription, input.backDescription].every(t => t === undefined || validText(t)) &&
    (input.theme === undefined || typeof input.theme === "string") &&
    (input.summary === undefined || validText(input.summary, BOOK_SUMMARY_MAX_LENGTH)) &&
    (input.isbn === undefined || validText(input.isbn, BOOK_ISBN_MAX_LENGTH)) &&
    (input.descriptions === undefined || (Array.isArray(input.descriptions) && input.descriptions.length === input.innerTexts.length && input.descriptions.every(t => validText(t)))) &&
    (input.storyId === undefined || validId(input.storyId)), "草稿分镜输入无效。" );
  check(input.theme === undefined || hasBookLayoutPreset(input.theme), "版式主题无效。");
  const { title, innerTexts, coverText, backText, storyId, descriptions, coverDescription, backDescription, theme, summary, isbn } = input;
  return withTransaction(db => {
    if (storyId) {
      if (!db.prepare("SELECT 1 FROM story_texts WHERE user_id = ? AND id = ?").get(userId, storyId)) return null;
      const row = db.prepare(`${selectDraft} AND story_id = ?`).get(userId, storyId) as DraftRow | undefined;
      if (row) return hydrate(row);
    }
    return insertDraft(userId, createDraftRecord({ title, innerTexts, coverText, backText, descriptions, coverDescription, backDescription, theme, summary, isbn }), storyId);
  });
}

export function updateDraft(userId: string, id: string, patch: UpdateDraftInput) {
  let retiredReferences: string[] = [];
  const result = withTransaction(db => {
    let draft = getDraft(userId, id);
    if (!draft) return null;
    check(patch && typeof patch === "object" && !Array.isArray(patch), "草稿更新无效。");
    const { title, style, theme, summary, isbn, characters, coverStyle, backStyle, pageTexts } = patch;
    let { pages } = patch;
    if (pageTexts !== undefined) {
      check(!pages && Array.isArray(pageTexts) && pageTexts.length > 0 &&
        pageTexts.every(p => p && validId(p.id) && validText(p.text) && validText(p.description) &&
          (p.characterIds === undefined || (Array.isArray(p.characterIds) &&
            p.characterIds.every(validId) &&
            new Set(p.characterIds).size === p.characterIds.length))), "页面文字或角色选择无效。");
      const changes = new Map(pageTexts.map(p => [p.id, p]));
      pages = currentRevision(draft).pages.map(page => {
        const change = changes.get(page.id);
        if (!change) return page;
        changes.delete(page.id);
        return {
          ...page,
          text: change.text,
          description: change.description,
          ...(change.characterIds === undefined ? {} : { characterIds: change.characterIds }),
        };
      });
      check(!changes.size, "页面已变更，请刷新后再修改。");
    }
    const now = nowIso();
    if (title !== undefined) {
      check(validText(title), "标题无效。");
      draft = renameDraftRecord(draft, title, now);
    }
    if (style !== undefined) {
      check(hasStylePreset(style), "画风无效。");
      draft.style = style;
    }
    if (theme !== undefined) {
      check(hasBookLayoutPreset(theme), "版式主题无效。");
      draft.theme = theme;
    }
    if (summary !== undefined) {
      check(validText(summary, BOOK_SUMMARY_MAX_LENGTH), "封面简介无效。");
      draft.summary = normalizeBookSummary(summary);
    }
    if (isbn !== undefined) {
      check(validText(isbn, BOOK_ISBN_MAX_LENGTH), "ISBN 无效。");
      draft.isbn = normalizeBookIsbn(isbn);
    }
    if (coverStyle !== undefined) draft.coverStyle = pageStyleOverrides(coverStyle, "封面样式");
    if (backStyle !== undefined) draft.backStyle = pageStyleOverrides(backStyle, "封底样式");
    if (characters !== undefined) {
      validateCharacters(characters);
      retiredReferences = retiredCharacterReferencePaths(userId, id, draft.characters, characters);
      draft.characters = characters;
    }
    if (pages !== undefined) {
      validatePages(pages);
      draft = applyDraftPages(draft, pages, now);
    }
    draft.updatedAt = now;
    db.prepare(`UPDATE drafts SET title = ?, style = ?, theme = ?, summary = ?, isbn = ?, cover_style = ?,
      back_style = ?, characters = ?, updated_at = ? WHERE user_id = ? AND id = ?`)
      .run(draft.title, draft.style, draft.theme, draft.summary, draft.isbn, serializePageStyle(draft.coverStyle),
        serializePageStyle(draft.backStyle), JSON.stringify(draft.characters), now, userId, id);
    // Only attempts whose page content changed are retired; other pages continue.
    if (pages !== undefined) {
      const retired = retireStalePageTasks(draft);
      if (retired.size) {
        draft = applyDraftPages(draft, currentRevision(draft).pages.map(page => retired.has(page.id)
          ? { ...page, imageStatus: "failed" as const, imageJobId: undefined, imageStartedAt: undefined, imageError: EDITED_PAGE_TASK_ERROR }
          : page), now);
      }
      writeCurrentPages(draft);
    }
    return draft;
  });
  if (retiredReferences.length) {
    void removeMediaObjects(CHARACTER_REFERENCE_BUCKET, retiredReferences).catch(() => {});
  }
  return result;
}

function revisionLabel(value: string | undefined) {
  if (value === undefined) return undefined;
  check(typeof value === "string" && value.trim().length <= DRAFT_REVISION_LABEL_MAX_LENGTH,
    `版本名称不能超过 ${DRAFT_REVISION_LABEL_MAX_LENGTH} 字。`);
  return value.trim() || undefined;
}

function checkPinnedCapacity(draft: StoryDraft, target: DraftRevision, pinned: boolean) {
  const alreadyPinned = draft.revisions.some(revision => revision.revision === target.revision && revision.pinned);
  if (!pinned || alreadyPinned) return;
  const pinnedRevisions = draft.revisions.filter(revision => revision.pinned);
  check(pinnedRevisions.length < DRAFT_PINNED_REVISION_LIMIT,
    `钉住版本最多 ${DRAFT_PINNED_REVISION_LIMIT} 个，请先取消${pinnedRevisions.slice(0, 3)
      .map(revision => `第 ${revision.revision} 版`).join("、")}中任一版本的钉住。`);
}

function writeRevisionMetadata(draftId: string, revision: DraftRevision) {
  getDatabase().prepare("UPDATE draft_revisions SET label = ?, pinned = ? WHERE draft_id = ? AND revision = ?")
    .run(revision.label ?? null, revision.pinned ? 1 : 0, draftId, revision.revision);
}

/** Creates (or deduplicates) a frozen snapshot and optionally names/pins it. */
export function snapshotDraftRevision(
  userId: string,
  id: string,
  input: { label?: string; pin?: boolean } = {},
) {
  return withTransaction(db => {
    const draft = getDraft(userId, id);
    if (!draft) return null;
    check(input && typeof input === "object" && !Array.isArray(input), "修订参数无效。");
    const label = revisionLabel(input.label);
    check(input.pin === undefined || typeof input.pin === "boolean", "钉住参数无效。");
    const now = nowIso();
    const snapshot = createDraftSnapshot(draft, undefined, now, { label, pinned: input.pin });
    if (snapshot.created) {
      const revision = snapshot.draft.revisions[snapshot.draft.revisions.length - 1];
      checkPinnedCapacity(draft, revision, revision.pinned);
      insertRevision(id, revision);
      pruneRevisions(snapshot.draft);
      db.prepare("UPDATE drafts SET updated_at = ? WHERE user_id = ? AND id = ?").run(now, userId, id);
      return { ...snapshot, revision: revision.revision };
    }

    // A labelled manual snapshot still has an effect when its content duplicates
    // the newest version: metadata is applied to that reused version.
    const target = draft.revisions[draft.revisions.length - 1];
    const nextLabel = input.label === undefined ? target.label : label;
    const nextPinned = input.pin === undefined ? target.pinned : input.pin;
    checkPinnedCapacity(draft, target, nextPinned);
    if (nextLabel !== target.label || nextPinned !== target.pinned) {
      const updated: DraftRevision = {
        ...target,
        ...(nextLabel ? { label: nextLabel } : { label: undefined }),
        pinned: nextPinned,
      };
      writeRevisionMetadata(id, updated);
      return {
        draft: {
          ...draft,
          revisions: draft.revisions.map(revision => revision.revision === target.revision ? updated : revision),
        },
        created: false,
        duplicateOf: target.revision,
        revision: target.revision,
      };
    }
    return { draft, created: false, duplicateOf: target.revision, revision: target.revision };
  });
}

export function updateDraftRevision(
  userId: string,
  id: string,
  revisionNumber: number,
  input: RevisionMetadataInput,
) {
  return withTransaction(() => {
    const draft = getDraft(userId, id);
    if (!draft) return null;
    check(Number.isInteger(revisionNumber) && revisionNumber > 0, "修订编号无效。");
    check(input && typeof input === "object" && !Array.isArray(input) &&
      (input.label !== undefined || input.pinned !== undefined), "至少提供版本名称或钉住状态。");
    const target = draft.revisions.find(revision => revision.revision === revisionNumber);
    check(target, "没有找到这个修订版本。");
    const label = input.label === undefined ? target.label : revisionLabel(input.label);
    const pinned = input.pinned ?? target.pinned;
    check(typeof pinned === "boolean", "钉住参数无效。");
    checkPinnedCapacity(draft, target, pinned);
    const updated: DraftRevision = {
      ...target,
      ...(label ? { label } : { label: undefined }),
      pinned,
    };
    writeRevisionMetadata(id, updated);
    return {
      ...draft,
      revisions: draft.revisions.map(revision => revision.revision === revisionNumber ? updated : revision),
    };
  });
}

export function deleteDraftRevision(userId: string, id: string, revisionNumber: number) {
  return withTransaction(db => {
    const draft = getDraft(userId, id);
    if (!draft) return null;
    check(Number.isInteger(revisionNumber) && revisionNumber > 0, "修订编号无效。");
    const target = draft.revisions.find(revision => revision.revision === revisionNumber);
    check(target, "没有找到这个修订版本。");
    check(revisionNumber !== currentRevision(draft).revision, "当前版本不能删除。");
    db.prepare("DELETE FROM draft_revisions WHERE draft_id = ? AND revision = ?").run(id, revisionNumber);
    return { ...draft, revisions: draft.revisions.filter(revision => revision.revision !== revisionNumber) };
  });
}

/** Restores text/styles, inherits illustrations by page id, and appends a version. */
export function restoreDraftRevision(userId: string, id: string, revisionNumber: number) {
  return withTransaction(db => {
    let draft = getDraft(userId, id);
    if (!draft) return null;
    check(Number.isInteger(revisionNumber) && draft.revisions.some(revision => revision.revision === revisionNumber),
      "恢复的修订无效。");
    const now = nowIso();
    draft = restoreRevisionInModel(draft, revisionNumber, now);
    const retired = retireStalePageTasks(draft);
    if (retired.size) {
      draft = applyDraftPages(draft, draft.pages.map(page => retired.has(page.id)
        ? { ...page, imageStatus: "failed" as const, imageJobId: undefined, imageStartedAt: undefined, imageError: EDITED_PAGE_TASK_ERROR }
        : page), now);
    }
    db.prepare(`UPDATE drafts SET title = ?, style = ?, theme = ?, summary = ?, isbn = ?, cover_style = ?,
      back_style = ?, updated_at = ? WHERE user_id = ? AND id = ?`)
      .run(draft.title, draft.style, draft.theme, draft.summary, draft.isbn,
        serializePageStyle(draft.coverStyle), serializePageStyle(draft.backStyle), now, userId, id);
    writeCurrentPages(draft);
    insertRevision(id, draft.revisions[draft.revisions.length - 1]);
    pruneRevisions(draft);
    return draft;
  });
}

/** Marks one page as owned by a background task. Returns the page it changed. */
export function beginDraftPageGeneration(input: {
  userId: string;
  draftId: string;
  pageId: string;
  jobId: string;
  now?: string;
}) {
  const startedAt = input.now ?? nowIso();
  return withTransaction((db) => {
    const row = db
      .prepare(`${selectDraft} AND id = ?`)
      .get(input.userId, input.draftId) as DraftRow | undefined;
    if (!row) return null;
    const draft = hydrate(row);
    const latest = currentRevision(draft);
    let started = false;
    const pages = latest.pages.map((page) => {
      if (page.id !== input.pageId) return page;
      started = true;
      return {
        ...page,
        imageStatus: "pending" as const,
        imageJobId: input.jobId,
        imageStartedAt: startedAt,
        imageError: undefined,
      };
    });
    if (!started) return null;
    writeDraft(input.userId, draft, pages, startedAt);
    const page = pages.find((item) => item.id === input.pageId)!;
    return { page };
  });
}

/**
 * Publishes a generated image. Fenced by the job id written when the page
 * became pending: a page replaced or restarted since then rejects the write.
 */
export function commitDraftPageImage(input: {
  userId: string;
  draftId: string;
  pageId: string;
  jobId: string;
  imageUrl: string;
  warning?: string;
  now?: string;
}) {
  const completedAt = input.now ?? nowIso();
  return withTransaction((db) => {
    const row = db
      .prepare(`${selectDraft} AND id = ?`)
      .get(input.userId, input.draftId) as DraftRow | undefined;
    if (!row) return false;
    const draft = hydrate(row);
    const latest = currentRevision(draft);
    const target = latest.pages.find((page) => page.id === input.pageId);
    if (!target || target.imageStatus !== "pending" || target.imageJobId !== input.jobId) {
      return false;
    }
    const pages = latest.pages.map((page) =>
      page.id !== input.pageId
        ? page
        : {
            ...page,
            imageUrl: input.imageUrl,
            imageStatus: "complete" as const,
            imageJobId: undefined,
            imageStartedAt: undefined,
            imageError: input.warning,
          },
    );
    writeDraft(input.userId, draft, pages, completedAt);
    return true;
  });
}

export function failDraftPageImage(input: {
  userId: string;
  draftId: string;
  pageId: string;
  jobId?: string;
  error: string;
  now?: string;
}) {
  const failedAt = input.now ?? nowIso();
  return withTransaction((db) => {
    const row = db
      .prepare(`${selectDraft} AND id = ?`)
      .get(input.userId, input.draftId) as DraftRow | undefined;
    if (!row) return false;
    const draft = hydrate(row);
    const latest = currentRevision(draft);
    const target = latest.pages.find((page) => page.id === input.pageId);
    if (!target) return false;
    if (target.imageStatus !== "pending") return false;
    // A task that no longer owns the page must not overwrite a newer attempt.
    if (input.jobId !== undefined && target.imageJobId !== input.jobId) return false;
    const pages = latest.pages.map((page) =>
      page.id !== input.pageId
        ? page
        : {
            ...page,
            imageStatus: "failed" as const,
            imageJobId: undefined,
            imageStartedAt: undefined,
            imageError: input.error,
          },
    );
    writeDraft(input.userId, draft, pages, failedAt);
    return true;
  });
}

/** Shared writer for the three page-level image transitions above. */
function writeDraft(userId: string, draft: StoryDraft, pages: DraftPage[], now: string) {
  const next = applyDraftPages(draft, pages, now);
  getDatabase()
    .prepare("UPDATE drafts SET updated_at = ? WHERE user_id = ? AND id = ?")
    .run(now, userId, draft.id);
  writeCurrentPages(next);
  return next;
}

export function deleteDraft(userId: string, id: string) {
  const deleted = getDatabase().prepare("DELETE FROM drafts WHERE user_id = ? AND id = ?").run(userId, id).changes > 0;
  if (deleted) {
    void removeMediaDirectory(DRAFT_IMAGE_BUCKET, `${userId}/${id}`).catch(() => {});
    void removeMediaDirectory(CHARACTER_REFERENCE_BUCKET, `${userId}/${id}`).catch(() => {});
  }
  return deleted;
}

export async function createDraftFromBook(userId: string, bookId: string) {
  check(validId(userId) && validId(bookId), "绘本标识无效。");
  const row = getDatabase().prepare(`SELECT title, style, theme, summary, isbn, pages_snapshot, characters_snapshot
    FROM books WHERE user_id = ? AND id = ?`).get(userId, bookId) as
    { title: string; style: StoryDraft["style"]; theme: string | null; summary: string | null; isbn: string | null; pages_snapshot: string; characters_snapshot: string } | undefined;
  if (!row) return null;
  const pages: (PublishedBookPage & { imagePath?: string })[] = JSON.parse(row.pages_snapshot);
  check(isSequentialBookPages(pages), "绘本页序无效。");
  pages.sort((a, b) => a.page - b.page);
  const draft = createDraftRecord({
    title: row.title, style: resolveStylePresetId(row.style), coverText: pages[0].text, backText: pages[pages.length - 1].text,
    innerTexts: pages.slice(1, -1).map(p => p.text),
    theme: resolveBookLayoutPresetId(row.theme), summary: row.summary ?? "", isbn: row.isbn ?? "",
  });
  const characters: PublishedBookCharacter[] = JSON.parse(row.characters_snapshot);
  draft.characters = characters.map(c => ({
    ...c, id: createWorkspaceId("char"), source: c.familyCharacterId ? "library" : "story",
  }));
  validateCharacters(draft.characters);
  for (const page of currentRevision(draft).pages) {
    page.characterIds = draft.characters.map(character => character.id);
    const source = pages[page.page];
    page.text = source.text;
    if (source.imagePath === undefined) continue;
    const expected = `${userId}/${bookId}/${bookAssetName(page)}`;
    check(source.imagePath === expected, "绘本插画路径无效。");
    const image = await readMediaObject("books", expected);
    check(image?.data.length, "原绘本插画缺失。");
    const path = `${userId}/${draft.id}/${page.id}.webp`;
    await writeMediaObject({ bucket: DRAFT_IMAGE_BUCKET, path, data: image.data, contentType: "image/webp" });
    page.imageUrl = buildMediaUrl(DRAFT_IMAGE_BUCKET, path);
    page.imageStatus = "complete";
  }
  try {
    const initialized = createDraftSnapshot({ ...draft, revisions: [] }, undefined, draft.updatedAt, { force: true }).draft;
    return withTransaction(() => insertDraft(userId, initialized));
  } catch (error) {
    await removeMediaDirectory(DRAFT_IMAGE_BUCKET, `${userId}/${draft.id}`).catch(() => {});
    throw error;
  }
}
