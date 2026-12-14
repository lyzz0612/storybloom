import { createWorkspaceId } from "@/lib/content-id";

export const STORY_TEXT_SOURCES = ["written", "pasted", "idea", "generated"] as const;
export type StoryTextSource = (typeof STORY_TEXT_SOURCES)[number];

/** Source is a category only. Inspiration context never belongs to a saved story. */
export interface StoryText {
  id: string;
  title: string;
  text: string;
  source: StoryTextSource;
  createdAt: string;
  updatedAt: string;
  hasDraft?: boolean;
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
    title: title.trim() || deriveStoryTextTitle(normalized),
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
    title: patch.title === undefined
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
