-- one row per anki day with reviews, pushed by the anki add-on (regiolantus/anki-site-stats)
-- through POST /api/anki. days with no reviews have no row.
CREATE TABLE IF NOT EXISTS anki_reviews (
  -- YYYY-MM-DD in anki's own calendar (local time, after the day rollover hour).
  date    TEXT    PRIMARY KEY,
  reviews INTEGER NOT NULL,
  seconds INTEGER NOT NULL
);
