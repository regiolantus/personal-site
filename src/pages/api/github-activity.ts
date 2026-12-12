// GET /api/github-activity  a year of github contributions for the home page heatmap.
// rendered on demand.
import type { APIRoute } from "astro";
import { fetchContributions } from "../../server/github";
import type { HeatmapResponse } from "../../types/heatmap";

export const prerender = false;

/** the calendar changes a few times a day at most. */
const TTL_MS = 60 * 60_000;

// in-memory per isolate, like /api/now-playing.
let cached: { at: number; body: HeatmapResponse } | null = null;
let inflight: Promise<HeatmapResponse> | null = null;

export const GET: APIRoute = async () => {
  if (cached && Date.now() - cached.at < TTL_MS) return json(cached.body);

  try {
    inflight ??= load();
    const body = await inflight;
    cached = { at: Date.now(), body };
    return json(body);
  } catch (err) {
    console.error(err);
    if (cached) return json(cached.body);
    const body: HeatmapResponse = {
      days: [],
      total: 0,
      error: "Could not load contributions",
    };
    return json(body, 502);
  } finally {
    inflight = null;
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
