// GET /api/now-playing  latest listenbrainz listen, with deezer art and preview id.
// rendered on demand.
import type { APIRoute } from "astro";
import { fetchLatestListen } from "../../server/listenbrainz";
import { findTrack, getTrack, type DeezerMatch } from "../../server/deezer";
import type { NowPlayingResponse } from "../../types/now-playing";

export const prerender = false;

/** how long one listenbrainz answer is reused, per worker isolate. */
const TTL_MS = 30_000;
/** deezer matches remembered per isolate; which song matches rarely changes. */
const MAX_MATCHES = 200;

// in-memory: the cache api does nothing on workers.dev, and this needs no extra binding.
let cached: { at: number; body: NowPlayingResponse } | null = null;
let inflight: Promise<NowPlayingResponse> | null = null;
const matches = new Map<string, DeezerMatch | null>();

export const GET: APIRoute = async () => {
  if (cached && Date.now() - cached.at < TTL_MS) return json(cached.body);

  try {
    // concurrent visitors share one upstream request.
    inflight ??= load();
    const body = await inflight;
    cached = { at: Date.now(), body };
    return json(body);
  } catch (err) {
    console.error(err);
    // stale beats nothing when listenbrainz hiccups.
    if (cached) return json(cached.body);
    return json({ track: null, error: "Could not load listens" }, 502);
  } finally {
    inflight = null;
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
    console.error(err);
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
