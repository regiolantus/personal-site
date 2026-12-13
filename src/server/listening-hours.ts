// a year of listenbrainz listens, counted per hour, for the home page punchcard.
// listenbrainz's own stats api has nothing for this account, so the worker keeps
// its own tally in D1 (migrations/0003_create_listen_hours.sql), topped up from the
// public listens api after a response is sent. the first syncs page back through
// the year a little at a time; after that each sync only fetches what is new.
import { env, waitUntil } from "cloudflare:workers";
import { fetchListenTimes } from "./listenbrainz";
import { logError } from "./log";

const HOUR_S = 3600;
/** hours the punchcard counts, ending now. */
export const WINDOW_HOURS = 365 * 24;
/**
 * listens per api call. small pages keep each one's json cheap to parse, which
 * matters on the workers free plan's cpu limit; ~250 is about two weeks of listening.
 */
const PAGE = 250;
/** api calls one sync may make; listenbrainz allows 30 per 10 seconds. */
const MAX_PAGES = 4;
/** gap between syncs once the year is counted. */
const SYNC_EVERY_MS = 15 * 60_000;
/** gap between syncs while still paging back through the year. */
const BACKFILL_EVERY_MS = 60_000;

interface SyncState {
  newest: number | null;
  oldest: number | null;
  done: number;
}

export interface Tally {
  /** [hour since the epoch, listens] for the window's hours with listens. */
  hours: [number, number][];
  /** listened_at of the oldest listen counted; null before the first sync. */
  oldest: number | null;
  /** true once counting reached the window's start or the first listen. */
  done: boolean;
}

export async function readTally(): Promise<Tally> {
  const since = Math.floor(Date.now() / 1000 / HOUR_S) - WINDOW_HOURS;
  const [hours, state] = await env.DB.batch<{ hour: number; listens: number } | SyncState>([
    env.DB.prepare(`SELECT hour, listens FROM listen_hours WHERE hour >= ?`).bind(since),
    env.DB.prepare(`SELECT newest, oldest, done FROM listen_sync WHERE id = 1`),
  ]);
  const sync = state.results[0] as SyncState | undefined;
  return {
    hours: (hours.results as { hour: number; listens: number }[]).map((r) => [r.hour, r.listens]),
    oldest: sync?.oldest ?? null,
    done: sync?.done === 1,
  };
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
      RETURNING newest, oldest, done`
  )
    .bind(now, SYNC_EVERY_MS, BACKFILL_EVERY_MS)
    .first<SyncState>();
  if (!state) return;

  let { newest, oldest } = state;
  let done = state.done === 1;
  const start = Math.floor(now / 1000) - WINDOW_HOURS * HOUR_S;
  // new listens come first, so a long backfill never leaves the newest hours stale.
  let caughtUp = false;

  for (let page = 0; page < MAX_PAGES; page++) {
    let times: number[];
    if (newest === null || oldest === null) {
      // first sync: the latest page.
      times = await fetchListenTimes({}, PAGE);
      if (times.length === 0) return;
      newest = times[0];
      oldest = times.at(-1)!;
      done = times.length < PAGE;
      caughtUp = true;
    } else if (!caughtUp) {
      // the page right after the newest counted, so the cursor never skips any.
      times = await fetchListenTimes({ minTs: newest }, PAGE);
      if (times.length) newest = times[0];
      caughtUp = times.length < PAGE;
      if (times.length === 0) continue;
    } else if (!done) {
      times = await fetchListenTimes({ maxTs: oldest }, PAGE);
      if (times.length) oldest = times.at(-1)!;
      done = times.length < PAGE || oldest <= start;
    } else {
      break;
    }
    await store(times, newest, oldest, done);
  }
}

/** adds a page of listens and moves the cursors, in one transaction. */
async function store(times: number[], newest: number, oldest: number, done: boolean): Promise<void> {
  const counts = new Map<number, number>();
  for (const t of times) {
    const hour = Math.floor(t / HOUR_S);
    counts.set(hour, (counts.get(hour) ?? 0) + 1);
  }
  // a day past the window, so a sync running late never trims what the read still shows.
  const keepFrom = Math.floor(Date.now() / 1000 / HOUR_S) - WINDOW_HOURS - 24;

  await env.DB.batch([
    // `WHERE true` keeps sqlite from reading ON CONFLICT as part of the select.
    env.DB.prepare(
      `INSERT INTO listen_hours (hour, listens)
       SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?) WHERE true
       ON CONFLICT (hour) DO UPDATE SET listens = listens + excluded.listens`
    ).bind(JSON.stringify([...counts])),
    env.DB.prepare(`UPDATE listen_sync SET newest = ?, oldest = ?, done = ? WHERE id = 1`).bind(
      newest,
      oldest,
      done ? 1 : 0
    ),
    env.DB.prepare(`DELETE FROM listen_hours WHERE hour < ?`).bind(keepFrom),
  ]);
}
