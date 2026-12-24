-- the last answer of /api/now-playing, so visitors get it at once instead of
-- waiting on listenbrainz (src/server/latest-listen.ts). one row, id 1.
CREATE TABLE IF NOT EXISTS latest_listen (
  id        INTEGER PRIMARY KEY CHECK (id = 1),
  -- the answer as json (NowPlayingResponse in src/types/now-playing.ts).
  body      TEXT    NOT NULL,
  -- unix ms the answer was loaded.
  loaded_at INTEGER NOT NULL,
  -- unix ms a refresh last started, whether or not it worked.
  tried_at  INTEGER NOT NULL
);
