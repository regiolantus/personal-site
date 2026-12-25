-- totals, deck progress and most-forgotten words for /study, as the anki add-on
-- (regiolantus/anki-site-stats) last pushed them through POST /api/anki. one row, id 1.
CREATE TABLE IF NOT EXISTS anki_stats (
  id        INTEGER PRIMARY KEY CHECK (id = 1),
  -- the snapshot as json (AnkiStats in src/types/anki.ts).
  body      TEXT    NOT NULL,
  -- unix ms it was pushed.
  pushed_at INTEGER NOT NULL
);
