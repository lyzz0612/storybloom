import "server-only";

import { createZipBlob } from "@/lib/client-zip";
import { getDatabase } from "@/lib/db/sqlite";
import { readMediaObject, listMediaObjects, removeMediaDirectory } from "@/lib/media/media-store";
import { withTransaction } from "@/lib/db/sqlite";

/**
 * Per-user data export and self-service deletion on SQLite + local media.
 * Replaces the hosted Supabase export/deletion pipeline.
 */
const USER_BUCKETS = ["story-archive", "family-photos", "family-voice-samples", "growth-record-photos", "inspiration-photos", "character-references", "drafts", "books"] as const;

type Row = Record<string, unknown>;

function rows(sql: string, ...params: unknown[]) {
  return getDatabase().prepare(sql).all(...params) as Row[];
}

function parseJsonFields(row: Row, fields: string[]) {
  const next = { ...row };
  for (const field of fields) {
    if (typeof next[field] === "string") {
      try {
        next[field] = JSON.parse(next[field] as string);
      } catch {
        // keep raw text
      }
    }
  }
  return next;
}

export function summarizeAccount(userId: string) {
  const count = (sql: string) =>
    (getDatabase().prepare(sql).get(userId) as { count: number }).count;
  return {
    inspirations: count("SELECT COUNT(*) AS count FROM inspirations WHERE user_id = ?"),
    stories: count("SELECT COUNT(*) AS count FROM story_texts WHERE user_id = ?"),
    drafts: count("SELECT COUNT(*) AS count FROM drafts WHERE user_id = ?"),
    books: count("SELECT COUNT(*) AS count FROM books WHERE user_id = ?"),
    characters: count("SELECT COUNT(*) AS count FROM family_characters WHERE user_id = ?"),
    voices: count("SELECT COUNT(*) AS count FROM family_character_voices WHERE user_id = ?"),
  };
}

function shanghaiDateKey(date = new Date()) {
  return new Date(date.getTime() + 8 * 3_600_000).toISOString().slice(0, 10);
}

/** ZIP with account.json, one JSON per story and every owned media file. */
export async function createAccountExportZip(user: { id: string; username: string; displayName: string | null }) {
  const stories = rows("SELECT id, client_story_id, title, story_snapshot, status, created_at, updated_at FROM stories WHERE user_id = ? ORDER BY created_at", user.id)
    .map((row) => parseJsonFields(row, ["story_snapshot"]));
  const characters = rows(
    "SELECT id, display_name, relationship, kind, description, source_photo_path, canonical_photo_path, cartoonize, status, created_at, updated_at FROM family_characters WHERE user_id = ? ORDER BY sort_order",
    user.id,
  );
  const voices = rows(
    "SELECT family_character_id, sample_audio_path, consent_version, created_at, updated_at FROM family_character_voices WHERE user_id = ?",
    user.id,
  );

  const entries: Array<{ name: string; data: Uint8Array | string }> = [
    {
      name: "account.json",
      data: JSON.stringify(
        {
          exportedAt: new Date().toISOString(),
          account: { id: user.id, username: user.username, displayName: user.displayName },
          characters,
          voices,
          inspirations: rows("SELECT * FROM inspirations WHERE user_id = ?", user.id),
          photos: rows("SELECT p.* FROM inspiration_photos p JOIN inspirations i ON i.id=p.inspiration_id WHERE i.user_id=?", user.id),
          storyTexts: rows("SELECT * FROM story_texts WHERE user_id = ?", user.id),
          drafts: rows("SELECT * FROM drafts WHERE user_id = ?", user.id).map(row => parseJsonFields(row, ["characters"])),
          revisions: rows("SELECT r.* FROM draft_revisions r JOIN drafts d ON d.id=r.draft_id WHERE d.user_id=?", user.id)
            .map(row => parseJsonFields(row, ["pages_snapshot"])),
          books: rows("SELECT * FROM books WHERE user_id = ?", user.id).map(row => parseJsonFields(row, ["pages_snapshot", "characters_snapshot"])),
          stories: stories.map(({ story_snapshot: _snapshot, ...rest }) => rest),
        },
        null,
        2,
      ),
    },
    ...stories.map((story) => ({
      name: `stories/${story.id}.json`,
      data: JSON.stringify(story, null, 2),
    })),
  ];

  for (const bucket of USER_BUCKETS) {
    for (const file of await listMediaObjects(bucket, user.id)) {
      const object = await readMediaObject(bucket, file.path);
      if (object) entries.push({ name: `media/${bucket}/${file.path}`, data: new Uint8Array(object.data) });
    }
  }

  return {
    blob: await createZipBlob(entries),
    fileName: `storybloom-${user.username}-${shanghaiDateKey()}.zip`,
  };
}

/**
 * Deletes the user's books, family characters and voices (media first, then
 * rows). The account itself stays; removing an account is an admin action.
 */
export async function deleteAccountContent(userId: string) {
  for (const bucket of USER_BUCKETS) await removeMediaDirectory(bucket, userId);
  withTransaction((db) => {
    db.prepare("DELETE FROM story_assets WHERE story_id IN (SELECT id FROM stories WHERE user_id = ?)").run(userId);
    for (const table of [
      "books",
      "drafts",
      "story_texts",
      "inspirations",
      "stories",
      "family_character_voices",
      "family_characters",
      "growth_record_photos",
      "growth_records",
      "growth_moment_assets",
      "storybook_versions",
      "growth_moments",
      "child_profiles",
      "favorites",
      "reading_progress",
      "account_settings",
    ]) {
      db.prepare(`DELETE FROM ${table} WHERE user_id = ?`).run(userId);
    }
  });
}
