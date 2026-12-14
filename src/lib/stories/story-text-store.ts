import "server-only";

import { z } from "zod";
import { getDatabase } from "@/lib/db/sqlite";
import {
  createStoryTextRecord,
  normalizeStoryText,
  STORY_TEXT_MAX_LENGTH,
  STORY_TEXT_SOURCES,
  STORY_TEXT_TITLE_MAX_LENGTH,
  type StoryText,
  updateStoryTextRecord,
} from "./story-text-model";

const title = z.string().trim().max(STORY_TEXT_TITLE_MAX_LENGTH);
const fields = z.object({
  title: title.optional(),
  text: z.string().transform(normalizeStoryText).pipe(z.string().min(1).max(STORY_TEXT_MAX_LENGTH)),
});
const creation = fields.extend({ source: z.enum(STORY_TEXT_SOURCES).optional() });
const changes = fields.extend({ title: z.string().trim() }).partial()
  .refine(({ title, text }) => title !== undefined || text !== undefined);

const selectStory = `SELECT s.id, s.title, s.text, s.source,
  s.created_at AS createdAt, s.updated_at AS updatedAt,
  EXISTS(SELECT 1 FROM drafts d WHERE d.user_id = s.user_id AND d.story_id = s.id) AS hasDraft
  FROM story_texts s WHERE s.user_id = ?`;

type Row = Omit<StoryText, "hasDraft"> & { hasDraft: number };

function fromRow(row: Row): StoryText {
  return { ...row, hasDraft: Boolean(row.hasDraft) };
}

export function listStoryTexts(userId: string) {
  return getDatabase().prepare<[string], Row>(`${selectStory} ORDER BY s.updated_at DESC, s.rowid DESC`)
    .all(userId).map(fromRow);
}

export function getStoryText(userId: string, id: string) {
  const row = getDatabase().prepare<[string, string], Row>(`${selectStory} AND s.id = ?`).get(userId, id);
  return row ? fromRow(row) : null;
}

export function createStoryText(userId: string, input: z.input<typeof creation>) {
  const story = createStoryTextRecord(creation.parse(input));
  getDatabase().prepare(`INSERT INTO story_texts (id, user_id, title, text, source, created_at, updated_at)
    VALUES (@id, @userId, @title, @text, @source, @createdAt, @updatedAt)`)
    .run({ ...story, userId });
  return { ...story, hasDraft: false };
}

export function saveStoryText(userId: string, id: string, patch: z.input<typeof changes>) {
  const story = getStoryText(userId, id);
  if (!story) return null;
  const input = changes.parse(patch);
  // A previously auto-derived title can include a trailing ellipsis beyond the limit.
  if (input.title !== undefined && input.title !== story.title) title.parse(input.title);
  const next = updateStoryTextRecord(story, input);
  getDatabase().prepare(`UPDATE story_texts SET title = ?, text = ?, updated_at = ?
    WHERE user_id = ? AND id = ?`).run(next.title, next.text, next.updatedAt, userId, id);
  return next;
}

export function deleteStoryText(userId: string, id: string) {
  return getDatabase().prepare("DELETE FROM story_texts WHERE user_id = ? AND id = ?")
    .run(userId, id).changes > 0;
}
