-- listenbrainz listens counted per utc hour, for the home page punchcard
-- (src/pages/api/listening-hours.ts). the route fills it from the public
-- listens api itself (src/server/listening-hours.ts); hours with no listens have no row.
CREATE TABLE IF NOT EXISTS listen_hours (
  -- hours since the unix epoch: floor(listened_at / 3600).
  hour    INTEGER PRIMARY KEY,
  listens INTEGER NOT NULL
);

-- how far the tally reaches. listens after `newest` are not counted yet, nor,
-- until `done`, those before `oldest`.
CREATE TABLE IF NOT EXISTS listen_sync (
  id        INTEGER PRIMARY KEY CHECK (id = 1),
  -- listened_at (unix seconds) of the newest and oldest listen counted.
  newest    INTEGER,
  oldest    INTEGER,
  -- 1 once counting went back a year, or to the first listen.
  done      INTEGER NOT NULL DEFAULT 0,
  -- unix ms of the last sync; a sync claims the row by moving it forward.
  synced_at INTEGER NOT NULL DEFAULT 0
);

INSERT OR IGNORE INTO listen_sync (id) VALUES (1);
