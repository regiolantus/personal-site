// GET /api/github-activity  a year of github contributions for the home page heatmap.
// rendered on demand.
import type { APIRoute } from "astro";
import { fetchContributions } from "../../server/github";
import { logError } from "../../server/log";
import { sharedLoad } from "../../server/shared-load";
import type { HeatmapResponse } from "../../types/heatmap";

export const prerender = false;

/** the calendar changes a few times a day at most. */
const TTL_MS = 60 * 60_000;

// in-memory per isolate, like /api/now-playing.
const calendar = sharedLoad(TTL_MS, load);

export const GET: APIRoute = async () => {
  try {
    return json(await calendar.get());
  } catch (err) {
    logError("github-activity", err);
    const stale = calendar.last();
    if (stale) return json(stale);
    const body: HeatmapResponse = {
      days: [],
      total: 0,
      error: "Could not load contributions",
    };
    return json(body, 502);
  }
};

export const ALL: APIRoute = () =>
  json({ error: "Method not allowed" }, 405, { Allow: "GET" });

async function load(): Promise<HeatmapResponse> {
  const days = await fetchContributions();
  return {
    days,
    total: days.reduce((sum, d) => sum + d.count, 0),
  };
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
      "Cache-Control": status === 200 ? "public, max-age=3600" : "no-store",
      ...headers,
    },
  });
}
