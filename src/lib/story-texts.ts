/**
 * A story is plain text the family wrote, pasted, or adapted from a moment.
 * It has no images, no pages, and no link to a draft: the storyboard is a
 * one-way function applied when a draft is created.
 */
import {
  WORKSPACE_STORE_STORY_TEXTS,
  createWorkspaceId,
  deleteWorkspaceRecord,
  readWorkspaceRecords,
  writeWorkspaceRecord,
} from "@/lib/workspace-db";

export type StoryTextSource = "written" | "pasted" | "idea" | "generated";

export interface StoryText {
  id: string;
  title: string;
  text: string;
  source: StoryTextSource;
  createdAt: string;
  updatedAt: string;
}

export const STORY_TEXT_TITLE_MAX_LENGTH = 40;
export const STORY_TEXT_MAX_LENGTH = 6000;
const FALLBACK_TITLE = "未命名故事";

export function normalizeStoryText(text: string) {
  return text.replace(/\r\n?/g, "\n").trim();
}

export function deriveStoryTextTitle(text: string, fallback = FALLBACK_TITLE) {
  const [firstLine] = normalizeStoryText(text).split("\n");
  const candidate = (firstLine || "").replace(/^#+\s*/, "").trim();
  if (!candidate) return fallback;
  return candidate.length > STORY_TEXT_TITLE_MAX_LENGTH
    ? `${candidate.slice(0, STORY_TEXT_TITLE_MAX_LENGTH)}…`
    : candidate;
}

function normalizeTitle(title: string, text: string) {
  const trimmed = title.trim();
  return trimmed || deriveStoryTextTitle(text);
}

export function createStoryTextRecord({
  id = createWorkspaceId("story"),
  title = "",
  text,
  source = "written",
  now = new Date().toISOString(),
}: {
  id?: string;
  title?: string;
  text: string;
  source?: StoryTextSource;
  now?: string;
}): StoryText {
  const normalized = normalizeStoryText(text);
  return {
    id,
    title: normalizeTitle(title, normalized),
    text: normalized,
    source,
    createdAt: now,
    updatedAt: now,
  };
}

export function updateStoryTextRecord(
  record: StoryText,
  patch: { title?: string; text?: string },
  now = new Date().toISOString(),
): StoryText {
  const text = patch.text === undefined ? record.text : normalizeStoryText(patch.text);
  return {
    ...record,
    text,
    title:
      patch.title === undefined
        ? record.title
        : patch.title.trim() || deriveStoryTextTitle(text, record.title),
    updatedAt: now,
  };
}

export function sortStoryTexts(records: StoryText[]) {
  return [...records].sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
  );
}

export async function listStoryTexts() {
  return sortStoryTexts(
    await readWorkspaceRecords<StoryText>(WORKSPACE_STORE_STORY_TEXTS),
  );
}

export async function getStoryText(id: string) {
  const records = await readWorkspaceRecords<StoryText>(WORKSPACE_STORE_STORY_TEXTS);
  return records.find((record) => record.id === id) ?? null;
}

export async function createStoryText(input: {
  title?: string;
  text: string;
  source?: StoryTextSource;
}) {
  const record = createStoryTextRecord(input);
  await writeWorkspaceRecord(WORKSPACE_STORE_STORY_TEXTS, record);
  return record;
}

export async function saveStoryText(
  id: string,
  patch: { title?: string; text?: string },
) {
  const existing = await getStoryText(id);
  if (!existing) return null;
  const next = updateStoryTextRecord(existing, patch);
  await writeWorkspaceRecord(WORKSPACE_STORE_STORY_TEXTS, next);
  return next;
}

export async function deleteStoryText(id: string) {
  await deleteWorkspaceRecord(WORKSPACE_STORE_STORY_TEXTS, id);
}
