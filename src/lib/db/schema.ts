export const SCHEMA_VERSION = 19;

/**
 * Idempotent schema for the single-file persistence layer.
 *
 * Notes:
 * - `user_id` columns are plain TEXT for now; the local `users` table arrives with
 *   the account change, which is also where ownership is enforced.
 * - No triggers: `updated_at` is written by the application so the schema stays
 *   readable and testable without a database round trip.
 */
export const SCHEMA_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS ai_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category TEXT NOT NULL, model TEXT NOT NULL, mode TEXT NOT NULL,
    created_at TEXT NOT NULL, duration_ms INTEGER NOT NULL,
    messages TEXT NOT NULL, output TEXT NOT NULL, error TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS ai_audit_recent ON ai_audit(category, id DESC)`,
  `CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS kv (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    expires_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS kv_expires_at ON kv (expires_at)`,
  `CREATE TABLE IF NOT EXISTS stories (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    client_story_id TEXT NOT NULL,
    title TEXT NOT NULL,
    story_snapshot TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (user_id, client_story_id)
  )`,
  `CREATE INDEX IF NOT EXISTS stories_user_updated ON stories (user_id, updated_at DESC)`,
  `CREATE TABLE IF NOT EXISTS story_assets (
    story_id TEXT NOT NULL REFERENCES stories (id) ON DELETE CASCADE,
    asset_key TEXT NOT NULL,
    rel_path TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    byte_size INTEGER,
    created_at TEXT NOT NULL,
    PRIMARY KEY (story_id, asset_key)
  )`,
  `CREATE TABLE IF NOT EXISTS child_profiles (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    display_name TEXT NOT NULL,
    birthday TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (user_id, id)
  )`,
  `CREATE TABLE IF NOT EXISTS family_characters (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    display_name TEXT NOT NULL,
    relationship TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'person',
    description TEXT,
    source_photo_path TEXT,
    canonical_photo_path TEXT,
    source_crop TEXT,
    canonical_crop TEXT,
    cartoonize INTEGER NOT NULL DEFAULT 0,
    canonical_generation_count INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'draft',
    error_message TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS family_characters_user ON family_characters (user_id, sort_order)`,
  // v18: preset appearance library groups (e.g. one series of dinosaur stories).
  `CREATE TABLE IF NOT EXISTS character_groups (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL COLLATE NOCASE,
    sort INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (user_id, name)
  )`,
  `CREATE INDEX IF NOT EXISTS character_groups_user ON character_groups (user_id, sort, created_at)`,
  `CREATE TABLE IF NOT EXISTS family_character_voices (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    family_character_id TEXT NOT NULL,
    sample_audio_path TEXT,
    provider TEXT NOT NULL DEFAULT 'mimo',
    status TEXT NOT NULL,
    consent_version TEXT,
    sample_sha256 TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS family_character_voices_character ON family_character_voices (family_character_id)`,
  `CREATE TABLE IF NOT EXISTS family_voice_revocations (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    voice_id TEXT NOT NULL,
    state TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    next_attempt_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS account_voice_deletion_locks (
    user_id TEXT PRIMARY KEY,
    request_id TEXT NOT NULL,
    acquired_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS growth_records (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    child_profile_id TEXT,
    saved_story_id TEXT,
    client_record_id TEXT NOT NULL,
    occurred_on TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    idea TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (user_id, client_record_id)
  )`,
  `CREATE INDEX IF NOT EXISTS growth_records_user ON growth_records (user_id, occurred_on DESC)`,
  `CREATE TABLE IF NOT EXISTS growth_record_photos (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    growth_record_id TEXT NOT NULL REFERENCES growth_records (id) ON DELETE CASCADE,
    storage_path TEXT NOT NULL,
    mime_type TEXT,
    byte_size INTEGER,
    sha256 TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS growth_record_photos_record ON growth_record_photos (growth_record_id)`,
  `CREATE TABLE IF NOT EXISTS growth_moments (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    child_profile_id TEXT,
    occurred_on TEXT NOT NULL,
    title TEXT,
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS growth_moment_assets (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    growth_moment_id TEXT NOT NULL REFERENCES growth_moments (id) ON DELETE CASCADE,
    storage_path TEXT NOT NULL,
    mime_type TEXT,
    byte_size INTEGER,
    sha256 TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS storybook_versions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    growth_moment_id TEXT REFERENCES growth_moments (id) ON DELETE SET NULL,
    saved_story_id TEXT REFERENCES stories (id) ON DELETE SET NULL,
    stage TEXT,
    style TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS favorites (
    user_id TEXT NOT NULL,
    content_type TEXT NOT NULL,
    content_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, content_type, content_id)
  )`,
  `CREATE TABLE IF NOT EXISTS reading_progress (
    user_id TEXT NOT NULL,
    content_type TEXT NOT NULL,
    content_id TEXT NOT NULL,
    progress_percent REAL NOT NULL DEFAULT 0,
    last_page INTEGER,
    completed_at TEXT,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, content_type, content_id)
  )`,
  `CREATE TABLE IF NOT EXISTS account_settings (
    user_id TEXT PRIMARY KEY,
    language TEXT,
    retention_preference TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  // v2: accounts created by the admin, server-side sessions, per-user quota.
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    display_name TEXT,
    disabled INTEGER NOT NULL DEFAULT 0,
    daily_limit INTEGER,
    created_at TEXT NOT NULL,
    created_by TEXT NOT NULL DEFAULT 'admin'
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user_id)`,
  `CREATE TABLE IF NOT EXISTS generations (
    user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    day TEXT NOT NULL,
    count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, day)
  )`,
  // v15: quota is charged per AI request again, so the per-scope charge table
  // introduced in v14 is dropped.
  `DROP TABLE IF EXISTS generation_charges`,
  // v4: model/provider settings edited in the admin console.
  `CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    is_secret INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
  )`,
  // v10: admin-managed illustration style and book layout presets.
  `CREATE TABLE IF NOT EXISTS style_presets (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    spine TEXT NOT NULL,
    style_lock TEXT NOT NULL,
    palette TEXT NOT NULL,
    sort INTEGER NOT NULL DEFAULT 0,
    is_builtin INTEGER NOT NULL DEFAULT 0,
    is_default INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS layout_presets (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    paper TEXT NOT NULL,
    ink TEXT NOT NULL,
    accent TEXT NOT NULL,
    font TEXT NOT NULL,
    sizes TEXT NOT NULL,
    sort INTEGER NOT NULL DEFAULT 0,
    is_builtin INTEGER NOT NULL DEFAULT 0,
    is_default INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS inspirations (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL,
    child_name TEXT NOT NULL, child_key TEXT NOT NULL, occurred_on TEXT NOT NULL,
    statement TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', facts TEXT NOT NULL DEFAULT '',
    allowed_imaginations TEXT NOT NULL DEFAULT '', reading_stage TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS inspirations_date ON inspirations(user_id, occurred_on DESC)`,
  `CREATE TABLE IF NOT EXISTS inspiration_photos (
    id TEXT PRIMARY KEY, inspiration_id TEXT NOT NULL REFERENCES inspirations(id) ON DELETE CASCADE,
    rel_path TEXT NOT NULL UNIQUE, name TEXT NOT NULL, position INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS inspiration_photo_order ON inspiration_photos(inspiration_id, position)`,
  `CREATE TABLE IF NOT EXISTS story_texts (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL, title TEXT NOT NULL, text TEXT NOT NULL,
    source TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS story_texts_updated ON story_texts(user_id, updated_at DESC)`,
  `CREATE TABLE IF NOT EXISTS drafts (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL, story_id TEXT REFERENCES story_texts(id) ON DELETE SET NULL,
    title TEXT NOT NULL, style TEXT NOT NULL, characters TEXT NOT NULL DEFAULT '[]',
    theme TEXT NOT NULL DEFAULT 'default', summary TEXT NOT NULL DEFAULT '', isbn TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS drafts_story ON drafts(user_id, story_id)`,
  `CREATE INDEX IF NOT EXISTS drafts_updated ON drafts(user_id, updated_at DESC)`,
  `CREATE TABLE IF NOT EXISTS draft_pages (
    draft_id TEXT NOT NULL REFERENCES drafts(id) ON DELETE CASCADE, page INTEGER NOT NULL,
    id TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, description TEXT NOT NULL,
    character_ids TEXT,
    image_url TEXT, image_status TEXT NOT NULL CHECK(image_status IN ('empty','pending','complete','failed')),
    PRIMARY KEY(draft_id, page), UNIQUE(draft_id, id)
  )`,
  `CREATE TABLE IF NOT EXISTS draft_revisions (
    draft_id TEXT NOT NULL REFERENCES drafts(id) ON DELETE CASCADE, revision INTEGER NOT NULL,
    created_at TEXT NOT NULL, page_count INTEGER NOT NULL, pages_snapshot TEXT NOT NULL,
    meta_snapshot TEXT, label TEXT, pinned INTEGER NOT NULL DEFAULT 0, content_hash TEXT,
    PRIMARY KEY(draft_id, revision)
  )`,
  // Background AI work outlives the request that started it. `process_id` is
  // the authority for "did this process die mid-run"; `payload` is kept so a
  // future change can requeue instead of failing on restart.
  `CREATE TABLE IF NOT EXISTS ai_tasks (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('draft_illustration','draft_board')),
    target_id TEXT NOT NULL,
    page_id TEXT,
    status TEXT NOT NULL CHECK(status IN ('queued','running','complete','failed','cancelled')),
    process_id TEXT NOT NULL,
    payload TEXT NOT NULL,
    prompt_hash TEXT,
    error TEXT,
    started_at TEXT NOT NULL,
    finished_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS ai_tasks_active ON ai_tasks(user_id, status)`,
  // One live attempt per page: the second tab joins the first instead of
  // paying for a second generation.
  `CREATE UNIQUE INDEX IF NOT EXISTS ai_tasks_one_active
     ON ai_tasks(target_id, page_id) WHERE status IN ('queued','running')`,
  // Source is optional: the book owns its snapshot even after draft deletion.
  `CREATE TABLE IF NOT EXISTS books (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    title TEXT NOT NULL,
    style TEXT NOT NULL,
    theme TEXT NOT NULL DEFAULT 'default', summary TEXT NOT NULL DEFAULT '', isbn TEXT NOT NULL DEFAULT '',
    page_count INTEGER NOT NULL,
    pages_snapshot TEXT NOT NULL,
    characters_snapshot TEXT NOT NULL,
    is_public INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS books_user_updated ON books (user_id, updated_at DESC)`,
  // v12: one flat category per book, owned by the creator and unique per owner.
  `CREATE TABLE IF NOT EXISTS book_categories (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL COLLATE NOCASE,
    sort INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (user_id, name)
  )`,
  `CREATE INDEX IF NOT EXISTS book_categories_user ON book_categories (user_id, sort, created_at)`,
  // v14: uploads/deletes of self-hosted fonts, including the licence record.
  `CREATE TABLE IF NOT EXISTS font_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    font_id TEXT NOT NULL, action TEXT NOT NULL, actor TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
  )`,
  // One rotatable key per user and one for the environment-backed admin.
  // Authentication uses only token_hash; ciphertext exists for explicit reveal.
  `CREATE TABLE IF NOT EXISTS mcp_credentials (
    subject_type TEXT NOT NULL CHECK(subject_type IN ('user', 'admin')),
    subject_id TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    token_ciphertext TEXT NOT NULL,
    token_hint TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    last_used_at TEXT,
    PRIMARY KEY(subject_type, subject_id)
  )`,
];

/**
 * Columns added after their table first shipped. `ensureSchema` adds each one
 * with ALTER TABLE when an older database lacks it (CREATE TABLE IF NOT EXISTS
 * never changes an existing table).
 */
export const ADDED_COLUMNS: ReadonlyArray<{ table: string; column: string; definition: string }> = [
  { table: "books", column: "draft_id", definition: "TEXT REFERENCES drafts(id) ON DELETE SET NULL" },
  { table: "books", column: "published_at", definition: "TEXT" },
  { table: "family_characters", column: "kind", definition: "TEXT NOT NULL DEFAULT 'person'" },
  { table: "family_characters", column: "source_crop", definition: "TEXT" },
  { table: "family_characters", column: "canonical_crop", definition: "TEXT" },
  { table: "family_characters", column: "status", definition: "TEXT NOT NULL DEFAULT 'draft'" },
  { table: "family_characters", column: "error_message", definition: "TEXT" },
  // Null means the preset is not filed under any group.
  { table: "family_characters", column: "group_id", definition: "TEXT" },
  { table: "draft_pages", column: "image_job_id", definition: "TEXT" },
  { table: "draft_pages", column: "image_started_at", definition: "TEXT" },
  { table: "draft_pages", column: "image_error", definition: "TEXT" },
  { table: "drafts", column: "theme", definition: "TEXT NOT NULL DEFAULT 'default'" },
  { table: "drafts", column: "summary", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "drafts", column: "isbn", definition: "TEXT NOT NULL DEFAULT ''" },
  // Per-draft cover/back-cover text and style overrides; NULL keeps the global values.
  { table: "drafts", column: "cover_style", definition: "TEXT" },
  { table: "drafts", column: "back_style", definition: "TEXT" },
  { table: "books", column: "theme", definition: "TEXT NOT NULL DEFAULT 'default'" },
  { table: "books", column: "summary", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "books", column: "isbn", definition: "TEXT NOT NULL DEFAULT ''" },
  { table: "books", column: "layout_style", definition: "TEXT" },
  // A parent can share one finished book on the home page; private by default.
  { table: "books", column: "is_public", definition: "INTEGER NOT NULL DEFAULT 0" },
  // Null means uncategorized; deleting a category only detaches its books.
  { table: "books", column: "category_id", definition: "TEXT REFERENCES book_categories(id) ON DELETE SET NULL" },
  // Object key prefix of the last successful R2 export (with trailing `/`), so
  // re-exporting can delete the previous folder even after a rename changed it.
  { table: "books", column: "r2_prefix", definition: "TEXT" },
  // Registry font picked for a layout preset; NULL keeps the legacy serif/sans.
  { table: "layout_presets", column: "font_id", definition: "TEXT" },
  // A revision records the layout settings of its moment; NULL on revisions
  // written before layout was versioned, which restore reads as "keep current".
  { table: "draft_revisions", column: "meta_snapshot", definition: "TEXT" },
  { table: "draft_revisions", column: "label", definition: "TEXT" },
  // Pinned revisions never consume the automatic 20-version window.
  { table: "draft_revisions", column: "pinned", definition: "INTEGER NOT NULL DEFAULT 0" },
  { table: "draft_revisions", column: "content_hash", definition: "TEXT" },
  // The live page row now carries its cast selection, so a version snapshot is
  // the only other copy of it.
  { table: "draft_pages", column: "character_ids", definition: "TEXT" },
];
