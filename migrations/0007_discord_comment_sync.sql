-- ramblings' comments and their discord threads kept in sync
-- (src/server/discord-sync.ts, with the bot at https://github.com/regiolantus/regiolantern).

-- the thread each rambling has, as the bot registered it.
CREATE TABLE IF NOT EXISTS rambling_threads (
  slug      TEXT PRIMARY KEY,
  -- discord ids are text: they don't fit a javascript number.
  thread_id TEXT NOT NULL UNIQUE,
  -- 1 once the thread was deleted in discord.
  closed    INTEGER NOT NULL DEFAULT 0
);

-- where the comment was written: 'site' or 'discord'.
ALTER TABLE comments ADD COLUMN source TEXT NOT NULL DEFAULT 'site';

-- the comment's message in the thread: the original of a discord comment, or the
-- copy of a site one. null while a site comment has no copy.
ALTER TABLE comments ADD COLUMN discord_message_id TEXT;

-- who wrote a discord comment, so everything of theirs can be found and deleted.
ALTER TABLE comments ADD COLUMN discord_author_id TEXT;

-- when a discord comment was last edited. null: never.
ALTER TABLE comments ADD COLUMN edited_at TEXT;

-- unix ms from which a site comment may be copied to its thread; null when there's
-- nothing to copy. older comments stay null: they're not copied over.
ALTER TABLE comments ADD COLUMN discord_due INTEGER;

CREATE UNIQUE INDEX IF NOT EXISTS idx_comments_discord_message ON comments (discord_message_id);
