// GET /api/listening-hours  a year of listenbrainz listens by weekday and hour,
// for the home page punchcard. rendered on demand; the tally lives in D1 and is
// topped up after each uncached answer (src/server/listening-hours.ts).
import type { APIRoute } from "astro";
import { readTally, syncInBackground, WINDOW_HOURS, type Tally } from "../../server/listening-hours";
import type { PunchcardResponse } from "../../types/punchcard";
import { logError } from "../../server/log";

export const prerender = false;

/** the hours are shown in the time zone of src/components/LocalTime.astro. */
const TIME_ZONE = "America/New_York";
const HOUR_MS = 3_600_000;
/** how long one answer is reused, per isolate; shorter while the year is still filling in. */
const TTL_MS = 5 * 60_000;
const FILLING_TTL_MS = 60_000;

// in-memory per isolate, like /api/github-activity.
let cached: { at: number; ttl: number; body: PunchcardResponse } | null = null;

export const GET: APIRoute = async () => {
  if (cached && Date.now() - cached.at < cached.ttl) return json(cached.body, cached.ttl);

  try {
    const body = punchcard(await readTally());
    const ttl = body.fullYear ? TTL_MS : FILLING_TTL_MS;
    if (body.since) cached = { at: Date.now(), ttl, body };
    syncInBackground();
    // an empty answer hides the card; never let a browser keep that.
    return json(body, body.since ? ttl : 0);
  } catch (err) {
    logError("listening-hours", err);
    if (cached) return json(cached.body, 0);
    return json(empty("Could not load listens"), 0, 500);
  }
};

export const ALL: APIRoute = () =>
  new Response(JSON.stringify({ error: "Method not allowed" }), {
    status: 405,
    headers: { "Content-Type": "application/json; charset=utf-8", Allow: "GET" },
  });

function punchcard(tally: Tally): PunchcardResponse {
  if (tally.oldest === null || tally.hours.length === 0) return empty();

  const counts = grid(() => 0);
  let total = 0;
  for (const [hour, listens] of tally.hours) {
    const { weekday, hourOfDay } = localHour(hour * HOUR_MS);
    counts[weekday][hourOfDay] += listens;
    total += listens;
  }

  const thresholds = quartiles(counts.flat());
  const levels = counts.map((row) =>
    row.map((c) => (c === 0 ? 0 : 1 + thresholds.filter((t) => c > t).length))
  );

  const start = Date.now() - WINDOW_HOURS * HOUR_MS;
  const firstCounted = Math.max(start, tally.oldest * 1000);
  return {
    counts,
    levels,
    total,
    since: localDate(firstCounted),
    // done with the oldest listen inside the window: the account is younger than a year.
    fullYear: tally.done && tally.oldest * 1000 <= start + 24 * HOUR_MS,
    timeZone: TIME_ZONE,
  };
}

function empty(error?: string): PunchcardResponse {
  return {
    counts: grid(() => 0),
    levels: grid(() => 0),
    total: 0,
    since: null,
    fullYear: false,
    timeZone: TIME_ZONE,
    ...(error ? { error } : {}),
  };
}

function grid(fill: () => number): number[][] {
  return Array.from({ length: 7 }, () => Array.from({ length: 24 }, fill));
}

const partsFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  hourCycle: "h23",
});

/** hours between utc and TIME_ZONE at `ms`, e.g. -5 in winter. */
function offsetHours(ms: number): number {
  const p = Object.fromEntries(partsFmt.formatToParts(ms).map((x) => [x.type, Number(x.value)]));
  return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour) - ms) / HOUR_MS);
}

/**
 * offset per utc day, null on the two days a year it changes. a day's offset
 * never changes, so the isolate keeps them: Intl is slow next to the thousands
 * of hours in a year.
 */
const dayOffsets = new Map<number, number | null>();

/** local weekday (0 = monday) and hour for an hour's utc start. */
function localHour(ms: number): { weekday: number; hourOfDay: number } {
  const day = Math.floor(ms / (24 * HOUR_MS));
  let offset = dayOffsets.get(day);
  if (offset === undefined) {
    const first = offsetHours(day * 24 * HOUR_MS);
    offset = first === offsetHours((day + 1) * 24 * HOUR_MS - HOUR_MS) ? first : null;
    dayOffsets.set(day, offset);
  }
  const local = new Date(ms + (offset ?? offsetHours(ms)) * HOUR_MS);
  return { weekday: (local.getUTCDay() + 6) % 7, hourOfDay: local.getUTCHours() };
}

function localDate(ms: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE }).format(ms);
}

/** 25th, 50th and 75th percentile of the busy hours, so levels 1–4 split them evenly. */
function quartiles(counts: number[]): number[] {
  const sorted = counts.filter((c) => c > 0).sort((a, b) => a - b);
  return [0.25, 0.5, 0.75].map((q) => sorted[Math.floor(q * (sorted.length - 1))]);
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
