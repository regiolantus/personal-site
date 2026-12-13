// GET /api/anilist-recent  my latest anime or manga list update, for the home page
// card. rendered on demand; shares one load with /api/anilist-activity.
import type { APIRoute } from "astro";
import { anilistYear } from "../../server/anilist-year";
import { logError } from "../../server/log";
import type { AnilistRecentResponse } from "../../types/anilist";

export const prerender = false;

export const GET: APIRoute = async () => {
  try {
    return json({ activity: (await anilistYear.get()).recent } satisfies AnilistRecentResponse);
  } catch (err) {
    logError("anilist-recent", err);
    const stale = anilistYear.last();
    if (stale) return json({ activity: stale.recent } satisfies AnilistRecentResponse);
    return json({ activity: null, error: "Could not load anime" } satisfies AnilistRecentResponse, 502);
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
