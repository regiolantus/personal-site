-- ramblings already announced in discord, so each is posted once
-- (scripts/announce-ramblings.ts, run after every deploy).
CREATE TABLE IF NOT EXISTS announced_ramblings (
  -- the post's file name without .md, as in /ramblings/<slug>.
  slug         TEXT PRIMARY KEY,
  announced_at TEXT NOT NULL
);

-- published before announcements existed; not news.
INSERT OR IGNORE INTO announced_ramblings (slug, announced_at) VALUES
  ('jobful', '2026-12-20T00:00:00.000Z'),
  ('where-are-the-other-language-learning-resources', '2026-12-20T00:00:00.000Z');
