// GET /api/listener-artists?user=<name>  a listenbrainz user's all-time top
// artists, for the taste comparison on /music (src/scripts/taste-compare.ts).
// fetched here rather than in the visitor's browser: a browser cannot send the
// user agent listenbrainz requires, and its bot check turns those requests away.
// each name's answer is kept an hour, so repeat comparisons and shared links
// cost listenbrainz nothing; the client paces what does reach it.
import type { APIRoute } from "astro";
import { fetchTopArtists, ListenBrainzError } from "../../server/listenbrainz";
import { logError } from "../../server/log";
import { sharedLoad, type SharedLoad } from "../../server/shared-load";
import type { ListenerArtistsResponse, ListenerProblem } from "../../types/music-taste";

export const prerender = false;

/** how long one name's answer is reused, per isolate; taste moves slowly. */
const TTL_MS = 60 * 60_000;
/** names remembered per isolate; the oldest is forgotten first. */
const MAX_NAMES = 200;
/** listenbrainz (musicbrainz) usernames are at most this long. */
export const MAX_NAME = 64;

const loads = new Map<string, SharedLoad<ListenerArtistsResponse>>();

export const GET: APIRoute = async ({ url }) => {
  const user = (url.searchParams.get("user") ?? "").trim();
  if (!user || user.length > MAX_NAME || /[\p{Cc}/]/u.test(user)) {
    return json({ user, artists: [], problem: "bad-name" }, 400, 0);
  }

  try {
    const body = await loadFor(user).get();
    return json(body, body.problem === "not-found" ? 404 : 200, TTL_MS);
  } catch (err) {
    const problem: ListenerProblem = err instanceof ListenBrainzError ? (err.kind as ListenerProblem) : "failed";
    if (problem === "failed") logError("listener-artists", err);
    return json({ user, artists: [], problem }, problem === "rate-limited" ? 503 : 502, 0);
  }
};

export const ALL: APIRoute = () =>
  new Response(JSON.stringify({ error: "Method not allowed" }), {
    status: 405,
    headers: { "Content-Type": "application/json; charset=utf-8", Allow: "GET" },
  });

/** one shared, cached load per name. answers about the account are kept; failures to reach listenbrainz are not. */
function loadFor(user: string): SharedLoad<ListenerArtistsResponse> {
  let load = loads.get(user);
  if (!load) {
    if (loads.size >= MAX_NAMES) loads.delete(loads.keys().next().value!);
    load = sharedLoad(TTL_MS, async (): Promise<ListenerArtistsResponse> => {
      try {
        const artists = await fetchTopArtists(user);
        return artists.length > 0 ? { user, artists } : { user, artists: [], problem: "no-listens" };
      } catch (err) {
        if (err instanceof ListenBrainzError && (err.kind === "not-found" || err.kind === "no-stats")) {
          return { user, artists: [], problem: err.kind };
        }
        throw err;
      }
    });
    loads.set(user, load);
  }
  return load;
}

function json(payload: ListenerArtistsResponse, status: number, maxAgeMs: number): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": maxAgeMs > 0 ? `public, max-age=${Math.round(maxAgeMs / 1000)}` : "no-store",
    },
  });
}
