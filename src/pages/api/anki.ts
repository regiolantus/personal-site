// GET  /api/anki  a year of anki reviews for the home page heatmap.
// POST /api/anki  replace stored days from `from` on, and the stats /study shows
//                 (src/pages/api/study.ts); sent by the anki add-on with `Authorization: Bearer
//                 <ANKI_TOKEN>` (https://github.com/regiolantus/anki-site-stats).
// rendered on demand; DB and ANKI_TOKEN come from cloudflare.config.ts.
import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { MAX_DAY_WORDS, MAX_PUSH_DAYS, type AnkiDay, type AnkiPush } from "../../types/anki";
import type { HeatmapDay, HeatmapResponse } from "../../types/heatmap";
import { count, isoDay, parseDayWords, parseStats, validDate } from "../../server/anki-stats";
import { bearerMatches } from "../../server/bearer";
import { logError } from "../../server/log";

export const prerender = false;

const DAY_MS = 86_400_000;
/** days the heatmap shows, ending at the newest day. */
const WINDOW_DAYS = 365;
/** a push larger than this is refused unread. a full one, words on every day, stays under it. */
const MAX_BODY_BYTES = 1024 * 1024;

/** a row of anki_reviews: the words are stored as json. */
interface DayRow {
  date: string;
  reviews: number;
  seconds: number;
  remembered: number | null;
  started: string | null;
  missed: string | null;
}

export const GET: APIRoute = async () => {
  try {
    // the newest day is anki's today, which may run a day ahead of utc.
    const since = isoDay(Date.now() - (WINDOW_DAYS + 1) * DAY_MS);
    const { results } = await env.DB.prepare(
      `SELECT date, reviews, seconds, remembered, started, missed
         FROM anki_reviews WHERE date >= ? ORDER BY date`
    )
      .bind(since)
      .all<DayRow>();

    const body = heatmap(results.map(toDay));
    // the card hides itself when empty; never let a browser keep that answer,
    // or the first push stays invisible there until it expires. a push should
    // show within a minute.
    const cache = body.days.length ? "public, max-age=60" : "no-store";
    return json(body, 200, { "Cache-Control": cache });
  } catch (err) {
    logError("anki", err);
    const body: HeatmapResponse = { days: [], total: 0, error: "Could not load reviews" };
    return json(body, 500);
  }
};

export const POST: APIRoute = async ({ request }) => {
  try {
    if (!(await bearerMatches(request.headers.get("Authorization"), env.ANKI_TOKEN))) {
      return json({ error: "Unauthorized" }, 401, { "WWW-Authenticate": "Bearer" });
    }
    if (Number(request.headers.get("Content-Length") ?? 0) > MAX_BODY_BYTES) {
      return json({ error: "Body too large" }, 413);
    }

    let data: unknown;
    try {
      data = await request.json();
    } catch {
      return json({ error: "Invalid JSON" }, 400);
    }
    const push = parsePush(data);
    if (typeof push === "string") return json({ error: push }, 400);

    // one transaction: drop the pushed range, then insert it whole, so days
    // whose reviews were deleted in anki disappear too. json_each keeps it to
    // two queries however many days come in.
    const writes = [
      env.DB.prepare(`DELETE FROM anki_reviews WHERE date >= ?`).bind(push.from),
      env.DB.prepare(
        // an object or list comes out of json_extract as json, a missing field as null.
        `INSERT INTO anki_reviews (date, reviews, seconds, remembered, started, missed)
         SELECT json_extract(value, '$.date'),
                json_extract(value, '$.reviews'),
                json_extract(value, '$.seconds'),
                json_extract(value, '$.remembered'),
                json_extract(value, '$.started'),
                json_extract(value, '$.missed')
           FROM json_each(?)`
      ).bind(JSON.stringify(push.days)),
    ];
    if (push.stats) {
      writes.push(
        env.DB.prepare(`INSERT OR REPLACE INTO anki_stats (id, body, pushed_at) VALUES (1, ?, ?)`).bind(
          JSON.stringify(push.stats),
          Date.now()
        )
      );
    }
    await env.DB.batch(writes);

    return json({ stored: push.days.length });
  } catch (err) {
    logError("anki", err);
    return json({ error: "Internal error" }, 500);
  }
};

export const ALL: APIRoute = () =>
  json({ error: "Method not allowed" }, 405, { Allow: "GET, POST" });

/** the push, or why it was refused. */
function parsePush(data: unknown): AnkiPush | string {
  if (typeof data !== "object" || data === null) return "Invalid JSON";
  const { from, days, stats } = data as Record<string, unknown>;
  if (!validDate(from)) return "`from` must be a YYYY-MM-DD date";
  if (!Array.isArray(days) || days.length > MAX_PUSH_DAYS) {
    return `\`days\` must be an array of at most ${MAX_PUSH_DAYS} days`;
  }

  const seen = new Set<string>();
  const clean: AnkiDay[] = [];
  for (const day of days) {
    const { date, reviews, seconds } = (day ?? {}) as Record<string, unknown>;
    if (!validDate(date) || date < from || seen.has(date)) {
      return "each day needs a unique YYYY-MM-DD `date` on or after `from`";
    }
    if (!count(reviews) || !count(seconds)) {
      return "`reviews` and `seconds` must be whole numbers from 0";
    }
    const words = parseDayWords(day);
    if (!words) {
      return `a day's \`remembered\` must be a percentage, \`started\` a \`count\` and up to ${MAX_DAY_WORDS} \`words\`, and \`missed\` up to ${MAX_DAY_WORDS} words with \`times\``;
    }
    seen.add(date);
    if (reviews > 0) clean.push({ date, reviews, seconds, ...words });
  }
  if (stats === undefined) return { from, days: clean };
  const parsed = parseStats(stats);
  return typeof parsed === "string" ? parsed : { from, days: clean, stats: parsed };
}

function toDay({ date, reviews, seconds, remembered, started, missed }: DayRow): AnkiDay {
  return {
    date,
    reviews,
    seconds,
    ...(remembered !== null && { remembered }),
    ...(started && { started: JSON.parse(started) }),
    ...(missed && { missed: JSON.parse(missed) }),
  };
}

/** a day's tooltip: the percentage remembered, and its new words, or on a day without any the ones that slipped. */
function details({ remembered, started, missed }: AnkiDay): Partial<HeatmapDay> {
  const note = remembered === undefined ? {} : { note: `${remembered}% remembered` };
  if (started) {
    const items = started.words.map(({ word, meaning }) => ({ title: word, note: meaning, lang: "ja" }));
    return { ...note, about: "New words", inline: true, items, more: started.count - items.length };
  }
  if (missed) {
    const items = missed.map(({ word, meaning, times }) => {
      const slips = times === 1 ? "missed once" : `missed ${times} times`;
      return { title: word, note: meaning ? `${meaning} · ${slips}` : slips, lang: "ja" };
    });
    return { ...note, about: "Words that tripped me up", inline: true, items };
  }
  return note;
}

/** every day of the window, oldest first, with levels and a streak; empty before the first push. */
function heatmap(rows: AnkiDay[]): HeatmapResponse {
  if (rows.length === 0) return { days: [], total: 0 };

  const byDate = new Map(rows.map((r) => [r.date, r]));
  const end = Math.max(Date.parse(isoDay(Date.now())), Date.parse(rows.at(-1)!.date));
  const thresholds = quartiles(rows.map((r) => r.reviews));

  const days: HeatmapDay[] = [];
  for (let i = WINDOW_DAYS - 1; i >= 0; i--) {
    const date = isoDay(end - i * DAY_MS);
    const row = byDate.get(date);
    const count = row?.reviews ?? 0;
    days.push({
      date,
      count,
      level: count === 0 ? 0 : 1 + thresholds.filter((t) => count > t).length,
      minutes: row ? Math.round(row.seconds / 60) : 0,
      ...(row && details(row)),
    });
  }

  const highlights: string[] = [];
  const streak = currentStreak(days);
  if (streak > 0) highlights.push(`Streak: ${streak} day${streak === 1 ? "" : "s"}`);
  const hours = Math.round(days.reduce((sum, d) => sum + (d.minutes ?? 0), 0) / 60);
  if (hours > 0) highlights.push(`${hours.toLocaleString("en-US")} h studied`);

  return { days, total: days.reduce((sum, d) => sum + d.count, 0), highlights };
}

/** 25th, 50th and 75th percentile of the busy days, so levels 1–4 split them evenly. */
function quartiles(counts: number[]): number[] {
  const sorted = counts.filter((c) => c > 0).sort((a, b) => a - b);
  return [0.25, 0.5, 0.75].map((q) => sorted[Math.floor(q * (sorted.length - 1))]);
}

/** days in a row with reviews, up to the newest; a newest day still empty doesn't break it, as in anki. */
function currentStreak(days: HeatmapDay[]): number {
  let i = days.length - 1;
  if (days[i].count === 0) i--;
  let streak = 0;
  for (; i >= 0 && days[i].count > 0; i--) streak++;
  return streak;
}

function json(
  payload: unknown,
  status = 200,
  headers: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...headers,
    },
  });
}
