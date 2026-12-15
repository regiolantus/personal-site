-- owner comments, automod holds, and private messages (the /messages page).

-- 1 when the site owner posted it while signed in at /inbox (src/server/owner.ts).
ALTER TABLE comments ADD COLUMN is_owner INTEGER NOT NULL DEFAULT 0;

-- why automod held the comment (src/server/moderation.ts). a held comment has
-- approved = 0 and a reason; one hidden by hand has approved = 0 and no reason.
ALTER TABLE comments ADD COLUMN flag_reason TEXT;

-- /random-stuff became /messages; its comments move with it.
UPDATE comments SET page = '/messages' WHERE page = '/random-stuff';

-- messages only the owner reads, at /inbox. never shown on the site.
CREATE TABLE IF NOT EXISTS messages (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT    NOT NULL,
  -- how to reply (email, discord...), as the sender typed it. '' when left blank.
  contact     TEXT    NOT NULL DEFAULT '',
  body        TEXT    NOT NULL,
  created_at  TEXT    NOT NULL,
  is_read     INTEGER NOT NULL DEFAULT 0,
  -- set when automod flagged it; the inbox folds the body away.
  flag_reason TEXT
);

CREATE INDEX IF NOT EXISTS idx_messages_created ON messages (created_at);
