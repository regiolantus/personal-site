// GET /api/now-playing  latest listenbrainz listen, with deezer art and preview id.
// rendered on demand.
import type { APIRoute } from "astro";
import { fetchLatestListen } from "../../server/listenbrainz";
import { findTrack, getTrack, type DeezerMatch } from "../../server/deezer";
import { logError } from "../../server/log";
import { sharedLoad } from "../../server/shared-load";
import type { NowPlayingResponse } from "../../types/now-playing";

export const prerender = false;

/** how long one listenbrainz answer is reused, per worker isolate. */
const TTL_MS = 30_000;
/** deezer matches remembered per isolate; which song matches rarely changes. */
const MAX_MATCHES = 200;

// in-memory: the cache api does nothing on workers.dev, and this needs no extra binding.
// concurrent visitors share one upstream request.
const latest = sharedLoad(TTL_MS, load);
const matches = new Map<string, DeezerMatch | null>();

export const GET: APIRoute = async () => {
  try {
    return json(await latest.get());
  } catch (err) {
    logError("now-playing", err);
    // stale beats nothing when listenbrainz hiccups.
    const stale = latest.last();
    if (stale) return json(stale);
    return json({ track: null, error: "Could not load listens" }, 502);
  }
};

export const ALL: APIRoute = () =>
  json({ error: "Method not allowed" }, 405, { Allow: "GET" });

async function load(): Promise<NowPlayingResponse> {
  const listen = await fetchLatestListen();
  if (!listen) return { track: null };

  const match = await matchFor(listen.artist, listen.name, listen.deezerId);
  return {
    track: {
      name: listen.name,
      artist: listen.artist,
      album: listen.album,
      url: listen.url ?? match?.link ?? null,
      image: match?.cover ?? listen.coverArt,
      nowPlaying: listen.nowPlaying,
      playedAt: listen.playedAt,
      preview: match ? { deezerId: match.id } : null,
    },
  };
}

/**
 * cached deezer match: the exact track musicbrainz links to, else a search.
 * failures return null without caching, so they retry later.
 */
async function matchFor(
  artist: string,
  name: string,
  deezerId: number | null
): Promise<DeezerMatch | null> {
  const key = `${artist}\n${name}`;
  if (matches.has(key)) return matches.get(key)!;

  try {
    const match = (deezerId && (await getTrack(deezerId))) || (await findTrack(artist, name));
    if (matches.size >= MAX_MATCHES) {
      matches.delete(matches.keys().next().value!);
    }
    matches.set(key, match);
    return match;
  } catch (err) {
    logError("now-playing deezer match", err);
    return null;
  }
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
      "Cache-Control": status === 200 ? "public, max-age=30" : "no-store",
      ...headers,
    },
  });
}
