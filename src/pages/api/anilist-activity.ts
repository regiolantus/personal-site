// GET /api/anilist-activity  a year of anime episodes from my anilist updates, for
// the home page heatmap. rendered on demand; shares one load with /api/anilist-recent.
import type { APIRoute } from "astro";
import { anilistYear } from "../../server/anilist-year";
import { logError } from "../../server/log";
import type { HeatmapResponse } from "../../types/heatmap";

export const prerender = false;

export const GET: APIRoute = async () => {
  try {
    return json((await anilistYear.get()).heatmap);
  } catch (err) {
    logError("anilist-activity", err);
    const stale = anilistYear.last();
    if (stale) return json(stale.heatmap);
    const body: HeatmapResponse = { days: [], total: 0, error: "Could not load anime" };
    return json(body, 502);
  }
};

export const ALL: APIRoute = () => json({ error: "Method not allowed" }, 405, { Allow: "GET" });

function json(payload: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": status === 200 ? "public, max-age=600" : "no-store",
      ...headers,
    },
  });
}
