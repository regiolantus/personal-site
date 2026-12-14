-- listenbrainz listens counted per utc day and artist, for the /music page's
-- top artists and hours listened (src/pages/api/music-stats.ts). filled by the
-- same background sync as listen_hours (src/server/listening-hours.ts).
CREATE TABLE IF NOT EXISTS listen_artist_days (
  -- days since the unix epoch: floor(listened_at / 86400).
  day     INTEGER NOT NULL,
  -- the first credited artist, as listenbrainz names them.
  artist  TEXT    NOT NULL,
  listens INTEGER NOT NULL,
  -- summed track length of the listens whose length is known, and how many those are.
  ms      INTEGER NOT NULL,
  timed   INTEGER NOT NULL,
  PRIMARY KEY (day, artist)
) WITHOUT ROWID;

-- the whole account, for the all-time line: listened_at of the first listen
-- ever, and the total listen count, both as of the last sync.
ALTER TABLE listen_sync ADD COLUMN first_listen INTEGER;
ALTER TABLE listen_sync ADD COLUMN all_time INTEGER;

-- count the year again from the start, so the artist tally covers it too.
DELETE FROM listen_hours;
UPDATE listen_sync SET newest = NULL, oldest = NULL, done = 0, synced_at = 0;
