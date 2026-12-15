// GET /api/music-stats  a year of listenbrainz listens in numbers, by day, month
// and artist, for the /music page. rendered on demand from the same D1 tally as
// the punchcard (src/server/listening-hours.ts), which it tops up after each
// uncached answer.
import type { APIRoute } from "astro";
import { readArtistPeriods, readArtists, readTally, syncInBackground, WINDOW_HOURS, type ArtistPeriod, type ArtistTally, type Tally } from "../../server/listening-hours";
import { dayString, HOUR_MS, localDate, localHour, TIME_ZONE } from "../../server/local-time";
import { logError } from "../../server/log";
import type { MusicStatsResponse } from "../../types/music-stats";

export const prerender = false;

/** artists in the top list. */
const TOP_ARTISTS = 10;
/** the shorter windows the top artists can also be shown for, in days; the year is always there. */
export const ARTIST_PERIODS = [7, 30, 90, 180];
/** months in the month-by-month chart, this one included. */
const MONTHS = 12;
/** how long one answer is reused, per isolate; shorter while the year is still filling in. */
const TTL_MS = 5 * 60_000;
const FILLING_TTL_MS = 60_000;

// in-memory per isolate, like /api/listening-hours.
let cached: { at: number; ttl: number; body: MusicStatsResponse } | null = null;

export const GET: APIRoute = async () => {
  if (cached && Date.now() - cached.at < cached.ttl) return json(cached.body, cached.ttl);

  try {
    const [tally, artists, periods] = await Promise.all([
      readTally(),
      readArtists(TOP_ARTISTS),
      readArtistPeriods(ARTIST_PERIODS, TOP_ARTISTS),
    ]);
    const body = musicStats(tally, artists, periods);
    const ttl = body.fullYear ? TTL_MS : FILLING_TTL_MS;
    if (body.since) cached = { at: Date.now(), ttl, body };
    syncInBackground();
    // an empty answer hides the stats; never let a browser keep that.
    return json(body, body.since ? ttl : 0);
  } catch (err) {
    logError("music-stats", err);
    if (cached) return json(cached.body, 0);
    return json(empty("Could not load listens"), 0, 500);
  }
};

export const ALL: APIRoute = () =>
  new Response(JSON.stringify({ error: "Method not allowed" }), {
    status: 405,
    headers: { "Content-Type": "application/json; charset=utf-8", Allow: "GET" },
  });

function musicStats(tally: Tally, artists: ArtistTally, periods: ArtistPeriod[]): MusicStatsResponse {
  if (tally.oldest === null || tally.hours.length === 0) return empty();

  const now = Date.now();
  const start = now - WINDOW_HOURS * HOUR_MS;
  const firstCounted = Math.max(start, tally.oldest * 1000);
  const firstDay = localHour(firstCounted).day;
  const today = localHour(now).day;

  // listens per local day, counted in days since the epoch.
  const perDay = new Map<number, number>();
  let total = 0;
  for (const [hour, listens] of tally.hours) {
    const { day } = localHour(hour * HOUR_MS);
    if (day < firstDay) continue;
    perDay.set(day, (perDay.get(day) ?? 0) + listens);
    total += listens;
  }

  let activeDays = 0;
  let run = 0;
  let longest: { days: number; end: number } | null = null;
  let busiest: { day: number; listens: number } | null = null;
  for (let day = firstDay; day <= today; day++) {
    const listens = perDay.get(day) ?? 0;
    if (listens === 0) {
      run = 0;
      continue;
    }
    activeDays++;
    run++;
    if (!longest || run > longest.days) longest = { days: run, end: day };
    if (!busiest || listens > busiest.listens) busiest = { day, listens };
  }

  // today may simply not have started yet; a streak through yesterday still counts.
  let currentStreak = 0;
  for (let day = (perDay.get(today) ?? 0) > 0 ? today : today - 1; day >= firstDay && (perDay.get(day) ?? 0) > 0; day--) {
    currentStreak++;
  }

  const days = today - firstDay + 1;
  return {
    since: dayString(firstDay),
    // done with the oldest listen inside the window: the account is younger than a year.
    fullYear: tally.done && tally.oldest * 1000 <= start + 24 * HOUR_MS,
    timeZone: TIME_ZONE,
    total,
    hours: artists.timed > 0 ? Math.round(((artists.ms / artists.timed) * total) / HOUR_MS) : null,
    dailyAverage: Math.round((total / days) * 10) / 10,
    activeDays,
    days,
    longestStreak: longest && {
      days: longest.days,
      start: dayString(longest.end - longest.days + 1),
      end: dayString(longest.end),
    },
    currentStreak,
    busiestDay: busiest && { date: dayString(busiest.day), listens: busiest.listens },
    months: months(perDay, firstDay, today),
    topArtists: artists.top,
    artists: artists.artists,
    // a window as long as the days counted so far would only repeat the year.
    artistPeriods: periods.filter((p) => p.days < days),
    allTime:
      tally.allTime !== null && tally.firstListen !== null
        ? { listens: tally.allTime, since: localDate(tally.firstListen * 1000) }
        : null,
  };
}

/** the last MONTHS local months up to today's, from the first counted day's month on. */
function months(perDay: Map<number, number>, firstDay: number, today: number): MusicStatsResponse["months"] {
  const [year, month] = dayString(today).split("-").map(Number);
  const firstMonth = dayString(firstDay).slice(0, 7);
  const out = new Map<string, number>();
  for (let i = MONTHS - 1; i >= 0; i--) {
    const key = new Date(Date.UTC(year, month - 1 - i, 1)).toISOString().slice(0, 7);
    if (key >= firstMonth) out.set(key, 0);
  }
  for (const [day, listens] of perDay) {
    const key = dayString(day).slice(0, 7);
    if (out.has(key)) out.set(key, out.get(key)! + listens);
  }
  return [...out].map(([month, listens]) => ({ month, listens }));
}

function empty(error?: string): MusicStatsResponse {
  return {
    since: null,
    fullYear: false,
    timeZone: TIME_ZONE,
    total: 0,
    hours: null,
    dailyAverage: 0,
    activeDays: 0,
    days: 0,
    longestStreak: null,
    currentStreak: 0,
    busiestDay: null,
    months: [],
    topArtists: [],
    artists: 0,
    artistPeriods: [],
    allTime: null,
    ...(error ? { error } : {}),
  };
}

function json(payload: unknown, maxAgeMs: number, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": maxAgeMs > 0 ? `public, max-age=${Math.round(maxAgeMs / 1000)}` : "no-store",
    },
  });
}
