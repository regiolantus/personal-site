// GET  /api/anki  a year of anki reviews for the home page heatmap.
// POST /api/anki  replace stored days from `from` on; sent by the anki add-on
//                 with `Authorization: Bearer <ANKI_TOKEN>`
//                 (https://github.com/regiolantus/anki-site-stats).
// rendered on demand; DB and ANKI_TOKEN come from cloudflare.config.ts.
import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { MAX_PUSH_DAYS, type AnkiDay, type AnkiPush } from "../../types/anki";
import type { HeatmapDay, HeatmapResponse } from "../../types/heatmap";
import { logError } from "../../server/log";

export const prerender = false;

const DAY_MS = 86_400_000;
/** days the heatmap shows, ending at the newest day. */
const WINDOW_DAYS = 365;
/** a push larger than this is refused unread. */
const MAX_BODY_BYTES = 64 * 1024;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const GET: APIRoute = async () => {
  try {
    // the newest day is anki's today, which may run a day ahead of utc.
    const since = isoDay(Date.now() - (WINDOW_DAYS + 1) * DAY_MS);
    const { results } = await env.DB.prepare(
      `SELECT date, reviews, seconds FROM anki_reviews WHERE date >= ? ORDER BY date`
    )
      .bind(since)
      .all<AnkiDay>();

    const body = heatmap(results);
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
    if (!(await authorized(request.headers.get("Authorization")))) {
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
    await env.DB.batch([
      env.DB.prepare(`DELETE FROM anki_reviews WHERE date >= ?`).bind(push.from),
      env.DB.prepare(
        `INSERT INTO anki_reviews (date, reviews, seconds)
         SELECT json_extract(value, '$.date'),
                json_extract(value, '$.reviews'),
                json_extract(value, '$.seconds')
           FROM json_each(?)`
      ).bind(JSON.stringify(push.days)),
    ]);

    return json({ stored: push.days.length });
  } catch (err) {
    logError("anki", err);
    return json({ error: "Internal error" }, 500);
  }
};

export const ALL: APIRoute = () =>
  json({ error: "Method not allowed" }, 405, { Allow: "GET, POST" });

/** compares hashes of both, every byte, so timing says nothing about how much of the token matched. */
async function authorized(header: string | null): Promise<boolean> {
  const expected = env.ANKI_TOKEN;
  const given = header?.match(/^Bearer\s+(\S+)$/)?.[1];
  if (!expected || !given) return false;
  const [a, b] = await Promise.all([sha256(given), sha256(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

/** the push, or why it was refused. */
function parsePush(data: unknown): AnkiPush | string {
  if (typeof data !== "object" || data === null) return "Invalid JSON";
  const { from, days } = data as Record<string, unknown>;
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
    seen.add(date);
    if (reviews > 0) clean.push({ date, reviews, seconds });
  }
  return { from, days: clean };
}

function validDate(value: unknown): value is string {
  // round-trips only for real calendar days (no 2026-02-30).
  return typeof value === "string" && DATE.test(value) && isoDay(Date.parse(value)) === value;
}

function count(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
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

function isoDay(ms: number): string {
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : "";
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
