// GET /api/now-playing  latest listenbrainz listen, with deezer art and preview id.
// rendered on demand. answers with the song saved in D1, however old, and refreshes
// it after the response, so no visitor waits on listenbrainz once one is saved.
import type { APIRoute } from "astro";
import { waitUntil } from "cloudflare:workers";
import { claimRefresh, readLatest, saveLatest, type SavedListen } from "../../server/latest-listen";
import { fetchLatestListen } from "../../server/listenbrainz";
import { findTrack, getTrack, type DeezerMatch } from "../../server/deezer";
import { logError } from "../../server/log";
import { sharedLoad } from "../../server/shared-load";
import type { NowPlayingResponse } from "../../types/now-playing";

export const prerender = false;

/** how long one listenbrainz answer is reused before a refresh. */
const TTL_MS = 30_000;
/** deezer matches remembered per isolate; which song matches rarely changes. */
const MAX_MATCHES = 200;

// for when D1 has no answer: the first load ever, or D1 failing. concurrent
// visitors share one upstream request.
const latest = sharedLoad(TTL_MS, load);
const matches = new Map<string, DeezerMatch | null>();

export const GET: APIRoute = async () => {
  const saved = await readSaved();
  if (saved) {
    const fresh = Date.now() - saved.loadedAt < TTL_MS;
    if (!fresh) waitUntil(refresh());
    // a browser must not keep an old song: the refresh may land a moment later.
    return json(saved.body, 200, fresh ? {} : { "Cache-Control": "no-store" });
  }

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

/** the saved answer; null when there is none or D1 fails. */
async function readSaved(): Promise<SavedListen | null> {
  try {
    return await readLatest();
  } catch (err) {
    logError("now-playing read", err);
    return null;
  }
}

/** loads a new answer, unless another request did or tried to within the ttl. never rejects. */
async function refresh(): Promise<void> {
  try {
    if (await claimRefresh(TTL_MS)) await load();
  } catch (err) {
    logError("now-playing refresh", err);
  }
}

/** asks listenbrainz and deezer, and saves the answer. */
async function load(): Promise<NowPlayingResponse> {
  const body = await fetchAnswer();
  try {
    await saveLatest(body);
  } catch (err) {
    logError("now-playing save", err);
  }
  return body;
}

async function fetchAnswer(): Promise<NowPlayingResponse> {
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
