// a year of listenbrainz listens, counted per hour (the punchcard) and per day
// and artist (the /music page). listenbrainz's own stats api has nothing for
// this account, so the worker keeps its own tally in D1 (migrations/0003 and
// 0004), topped up from the public listens api after a response is sent. the
// first syncs page back through the year a little at a time; after that each
// sync only fetches what is new.
import { env, waitUntil } from "cloudflare:workers";
import { fetchListenCount, fetchListens, type ListenStat } from "./listenbrainz";
import { logError } from "./log";

const HOUR_S = 3600;
const DAY_S = 86_400;
/** hours the punchcard counts, ending now. */
export const WINDOW_HOURS = 365 * 24;
/**
 * listens per api call. small pages keep each one's json cheap to parse, which
 * matters on the workers free plan's cpu limit; ~250 is about two weeks of listening.
 */
const PAGE = 250;
/** api calls one sync may make; listenbrainz paces them a second apart (src/server/listenbrainz.ts). */
const MAX_PAGES = 4;
/** gap between syncs once the year is counted. */
const SYNC_EVERY_MS = 15 * 60_000;
/** gap between syncs while still paging back through the year. */
const BACKFILL_EVERY_MS = 60_000;

interface SyncState {
  newest: number | null;
  oldest: number | null;
  done: number;
  first_listen: number | null;
  all_time: number | null;
}

export interface Tally {
  /** [hour since the epoch, listens] for the window's hours with listens. */
  hours: [number, number][];
  /** listened_at of the oldest listen counted; null before the first sync. */
  oldest: number | null;
  /** true once counting reached the window's start or the first listen. */
  done: boolean;
  /** listened_at of the account's first listen ever; null until a sync learns it. */
  firstListen: number | null;
  /** every listen the account has, as of the last sync; null until one learns it. */
  allTime: number | null;
}

export async function readTally(): Promise<Tally> {
  const since = Math.floor(Date.now() / 1000 / HOUR_S) - WINDOW_HOURS;
  const [hours, state] = await env.DB.batch<{ hour: number; listens: number } | SyncState>([
    env.DB.prepare(`SELECT hour, listens FROM listen_hours WHERE hour >= ?`).bind(since),
    env.DB.prepare(`SELECT newest, oldest, done, first_listen, all_time FROM listen_sync WHERE id = 1`),
  ]);
  const sync = state.results[0] as SyncState | undefined;
  return {
    hours: (hours.results as { hour: number; listens: number }[]).map((r) => [r.hour, r.listens]),
    oldest: sync?.oldest ?? null,
    done: sync?.done === 1,
    firstListen: sync?.first_listen ?? null,
    allTime: sync?.all_time ?? null,
  };
}

export interface ArtistTally {
  /** the most listened artists, most first. */
  top: { name: string; listens: number }[];
  /** distinct artists. */
  artists: number;
  listens: number;
  /** summed length of the `timed` listens whose length is known. */
  ms: number;
  timed: number;
}

/**
 * the last 365 utc days by artist. whole utc days, so the window can start up
 * to a day before the punchcard's.
 */
export async function readArtists(limit: number): Promise<ArtistTally> {
  const since = Math.floor(Date.now() / 1000 / DAY_S) - WINDOW_HOURS / 24;
  const [top, totals] = await env.DB.batch<
    { artist: string; listens: number } | { artists: number; listens: number | null; ms: number | null; timed: number | null }
  >([
    env.DB.prepare(
      `SELECT artist, SUM(listens) AS listens FROM listen_artist_days WHERE day >= ?
       GROUP BY artist ORDER BY listens DESC, artist LIMIT ?`
    ).bind(since, limit),
    env.DB.prepare(
      `SELECT COUNT(DISTINCT artist) AS artists, SUM(listens) AS listens, SUM(ms) AS ms, SUM(timed) AS timed
       FROM listen_artist_days WHERE day >= ?`
    ).bind(since),
  ]);
  const t = totals.results[0] as { artists: number; listens: number | null; ms: number | null; timed: number | null };
  return {
    top: (top.results as { artist: string; listens: number }[]).map((r) => ({ name: r.artist, listens: r.listens })),
    artists: t?.artists ?? 0,
    listens: t?.listens ?? 0,
    ms: t?.ms ?? 0,
    timed: t?.timed ?? 0,
  };
}

export interface ArtistPeriod {
  /** the window: the last `days` utc days, and today so far. */
  days: number;
  /** distinct artists in it. */
  artists: number;
  /** the most listened artists in it, most first. */
  top: { name: string; listens: number }[];
}

/** top artists for each shorter window, in one round trip; windows past the year's are cut to it. */
export async function readArtistPeriods(periods: number[], limit: number): Promise<ArtistPeriod[]> {
  if (periods.length === 0) return [];
  const today = Math.floor(Date.now() / 1000 / DAY_S);
  const statements = periods.flatMap((days) => {
    const since = today - Math.min(days, WINDOW_HOURS / 24);
    return [
      env.DB.prepare(
        `SELECT artist, SUM(listens) AS listens FROM listen_artist_days WHERE day >= ?
         GROUP BY artist ORDER BY listens DESC, artist LIMIT ?`
      ).bind(since, limit),
      env.DB.prepare(`SELECT COUNT(DISTINCT artist) AS artists FROM listen_artist_days WHERE day >= ?`).bind(since),
    ];
  });
  const results = await env.DB.batch<{ artist: string; listens: number } | { artists: number }>(statements);
  return periods.map((days, i) => ({
    days,
    top: (results[2 * i].results as { artist: string; listens: number }[]).map((r) => ({ name: r.artist, listens: r.listens })),
    artists: (results[2 * i + 1].results[0] as { artists: number } | undefined)?.artists ?? 0,
  }));
}

// one sync per isolate at a time; the D1 claim in sync() covers the rest.
let syncing: Promise<void> | null = null;

/** tops up the tally once the response is sent, if a sync is due. */
export function syncInBackground(): void {
  if (syncing) return;
  syncing = sync()
    .catch((err) => logError("listening-hours sync", err))
    .finally(() => (syncing = null));
  waitUntil(syncing);
}

async function sync(): Promise<void> {
  const now = Date.now();
  // claim the sync: only the request that moves synced_at forward runs it.
  const state = await env.DB.prepare(
    `UPDATE listen_sync SET synced_at = ?1
      WHERE id = 1 AND synced_at <= ?1 - CASE done WHEN 1 THEN ?2 ELSE ?3 END
      RETURNING newest, oldest, done, first_listen`
  )
    .bind(now, SYNC_EVERY_MS, BACKFILL_EVERY_MS)
    .first<SyncState>();
  if (!state) return;

  let { newest, oldest } = state;
  let done = state.done === 1;
  let firstListen = state.first_listen;
  const start = Math.floor(now / 1000) - WINDOW_HOURS * HOUR_S;
  // new listens come first, so a long backfill never leaves the newest hours stale.
  let caughtUp = false;

  for (let page = 0; page < MAX_PAGES; page++) {
    let listens: ListenStat[];
    let fetched: Awaited<ReturnType<typeof fetchListens>>;
    if (newest === null || oldest === null) {
      // first sync: the latest page.
      fetched = await fetchListens({}, PAGE);
      listens = fetched.listens;
      if (listens.length === 0) break;
      newest = listens[0].at;
      oldest = listens.at(-1)!.at;
      done = listens.length < PAGE;
      caughtUp = true;
    } else if (!caughtUp) {
      // the page right after the newest counted, so the cursor never skips any.
      fetched = await fetchListens({ minTs: newest }, PAGE);
      listens = fetched.listens;
      if (listens.length) newest = listens[0].at;
      caughtUp = listens.length < PAGE;
      firstListen = fetched.firstListen ?? firstListen;
      if (listens.length === 0) continue;
    } else if (!done) {
      fetched = await fetchListens({ maxTs: oldest }, PAGE);
      listens = fetched.listens;
      if (listens.length) oldest = listens.at(-1)!.at;
      done = listens.length < PAGE || oldest <= start;
    } else {
      break;
    }
    firstListen = fetched.firstListen ?? firstListen;
    await store(listens, newest, oldest, done, firstListen);
  }

  // the all-time count, once per sync; the year's tally stands without it.
  try {
    const count = await fetchListenCount();
    await env.DB.prepare(`UPDATE listen_sync SET all_time = ? WHERE id = 1`).bind(count).run();
  } catch (err) {
    logError("listening-hours listen count", err);
  }
}

/** adds a page of listens and moves the cursors, in one transaction. */
async function store(
  listens: ListenStat[],
  newest: number,
  oldest: number,
  done: boolean,
  firstListen: number | null
): Promise<void> {
  const counts = new Map<number, number>();
  // "day artist" -> [day, artist, listens, ms, timed]
  const artists = new Map<string, [number, string, number, number, number]>();
  for (const { at, artist, ms } of listens) {
    const hour = Math.floor(at / HOUR_S);
    counts.set(hour, (counts.get(hour) ?? 0) + 1);
    const day = Math.floor(at / DAY_S);
    const key = `${day} ${artist}`;
    const row = artists.get(key) ?? artists.set(key, [day, artist, 0, 0, 0]).get(key)!;
    row[2]++;
    if (ms !== null) {
      row[3] += ms;
      row[4]++;
    }
  }
  // a day past the window, so a sync running late never trims what the read still shows.
  const keepFrom = Math.floor(Date.now() / 1000 / HOUR_S) - WINDOW_HOURS - 24;
  const keepFromDay = Math.floor(Date.now() / 1000 / DAY_S) - WINDOW_HOURS / 24 - 1;

  await env.DB.batch([
    // `WHERE true` keeps sqlite from reading ON CONFLICT as part of the select.
    env.DB.prepare(
      `INSERT INTO listen_hours (hour, listens)
       SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?) WHERE true
       ON CONFLICT (hour) DO UPDATE SET listens = listens + excluded.listens`
    ).bind(JSON.stringify([...counts])),
    env.DB.prepare(
      `INSERT INTO listen_artist_days (day, artist, listens, ms, timed)
       SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'),
              json_extract(value, '$[3]'), json_extract(value, '$[4]') FROM json_each(?) WHERE true
       ON CONFLICT (day, artist) DO UPDATE SET listens = listens + excluded.listens,
         ms = ms + excluded.ms, timed = timed + excluded.timed`
    ).bind(JSON.stringify([...artists.values()])),
    env.DB.prepare(`UPDATE listen_sync SET newest = ?, oldest = ?, done = ?, first_listen = ? WHERE id = 1`).bind(
      newest,
      oldest,
      done ? 1 : 0,
      firstListen
    ),
    env.DB.prepare(`DELETE FROM listen_hours WHERE hour < ?`).bind(keepFrom),
    env.DB.prepare(`DELETE FROM listen_artist_days WHERE day < ?`).bind(keepFromDay),
  ]);
}
