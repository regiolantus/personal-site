// GET /api/music-taste  my top artists over the last year, from the D1 tally the
// listening-hours sync keeps, for the taste comparison on /music. the visitor's
// side comes straight from listenbrainz in their browser.
import type { APIRoute } from "astro";
import { readArtists } from "../../server/listening-hours";
import { logError } from "../../server/log";
import type { MusicTasteResponse } from "../../types/music-taste";

export const prerender = false;

/** artists sent; listenbrainz sends at most this many for the visitor, too. */
export const TASTE_ARTISTS = 1000;
/** taste moves slowly; one answer is reused this long, per isolate. */
const TTL_MS = 30 * 60_000;

let cached: { at: number; body: MusicTasteResponse } | null = null;

export const GET: APIRoute = async () => {
  if (cached && Date.now() - cached.at < TTL_MS) return json(cached.body, TTL_MS);

  try {
    const { top } = await readArtists(TASTE_ARTISTS);
    const body: MusicTasteResponse = { artists: top };
    if (top.length > 0) cached = { at: Date.now(), body };
    // an empty answer would break the comparison; never let a browser keep that.
    return json(body, top.length > 0 ? TTL_MS : 0);
  } catch (err) {
    logError("music-taste", err);
    if (cached) return json(cached.body, 0);
    return json({ artists: [], error: "Could not load listens" } satisfies MusicTasteResponse, 0, 500);
  }
};

export const ALL: APIRoute = () =>
  new Response(JSON.stringify({ error: "Method not allowed" }), {
    status: 405,
    headers: { "Content-Type": "application/json; charset=utf-8", Allow: "GET" },
  });

function json(payload: unknown, maxAgeMs: number, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": maxAgeMs > 0 ? `public, max-age=${Math.round(maxAgeMs / 1000)}` : "no-store",
    },
  });
}
