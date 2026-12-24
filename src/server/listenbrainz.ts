// latest listen, pages of listens, and the listen count, from listenbrainz, and
// any user's top artists for the taste comparison. public api, no token needed
// to read. docs: https://listenbrainz.readthedocs.io/en/latest/users/api/core.html
//
// listenbrainz asks every app for at most one call a second and a user agent
// naming it ("Rate limiting" and "User-agent" in the api docs); apps that don't
// may be blocked without notice. every call here goes through one pacer, so a
// worker isolate never calls faster than that, and waits out a spent window.
import { userAgent } from "../site";
import { createPacer, PacerBusy } from "./pacer";

export const LISTENBRAINZ_USER = "regiolantus";
export const LASTFM_PROFILE = "https://www.last.fm/user/regiolantus";
export const LISTENBRAINZ_PROFILE = `https://listenbrainz.org/user/${LISTENBRAINZ_USER}/`;

const ROOT = "https://api.listenbrainz.org/1";
const API = `${ROOT}/user/${LISTENBRAINZ_USER}`;

// 1000 in the site (astro.config.ts), 0 in tests (vitest.config.ts).
declare const __LB_MIN_GAP_MS__: number;
const pacer = createPacer(__LB_MIN_GAP_MS__);
/** longest a call waits for its slot before giving up; keeps a visitor's request from hanging. */
const MAX_WAIT_MS = 5_000;
/**
 * longest one call may take. workers stop background work 30s after the response,
 * so the two calls of fetchLatestListen must fit in that together.
 */
const TIMEOUT_MS = 12_000;

/** why a listenbrainz call failed, for callers that tell people. */
export type ListenBrainzFailure = "not-found" | "no-stats" | "rate-limited" | "blocked" | "failed";

export class ListenBrainzError extends Error {
  constructor(
    readonly kind: ListenBrainzFailure,
    message: string
  ) {
    super(message);
  }
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEEZER_TRACK = /^https:\/\/(?:www\.)?deezer\.com\/(?:[a-z]{2}\/)?track\/(\d+)/;

export interface Listen {
  name: string;
  artist: string;
  album: string;
  /** song page; only http(s), since listen data comes from any scrobbler. */
  url: string | null;
  nowPlaying: boolean;
  playedAt: string | null;
  /** cover art archive image, when listenbrainz mapped the listen to a release. */
  coverArt: string | null;
  /** exact deezer track id, when musicbrainz links the recording to one. */
  deezerId: number | null;
}

interface LbListen {
  listened_at?: number;
  playing_now?: boolean;
  track_metadata: {
    artist_name: string;
    track_name: string;
    release_name?: string;
    additional_info?: {
      origin_url?: string;
      /** each credited artist, from scrobblers that know them (spotify does). */
      artist_names?: unknown;
      duration_ms?: unknown;
      /** seconds; older scrobblers send this instead of duration_ms. */
      duration?: unknown;
    };
    mbid_mapping?: {
      recording_mbid?: string;
      caa_release_mbid?: string;
      /** the release's front cover, as the cover art archive numbers it. */
      caa_id?: unknown;
      url_rels?: { type: string; url: string }[];
      artists?: { artist_credit_name?: unknown }[];
    };
  };
}

interface LbPayload {
  listens?: LbListen[];
  /** listened_at of the account's first listen ever. */
  oldest_listen_ts?: number;
}

/**
 * the song playing now, else the last one listened to; null with no listens.
 * throws when the last listen is needed and does not load, so a failure is
 * never taken for an account with no listens.
 */
export async function fetchLatestListen(): Promise<Listen | null> {
  // one after the other, as the rate limit asks; the last listen only when nothing plays.
  let playingError: unknown = null;
  try {
    const [now] = await getListens("/playing-now");
    if (now) return toListen(now);
  } catch (err) {
    playingError = err;
  }
  try {
    const [last] = await getListens("/listens?count=1");
    return last ? toListen(last) : null;
  } catch (err) {
    const reasons = playingError ? `${reason(playingError)}; ${reason(err)}` : reason(err);
    throw new Error(`listenbrainz unreachable: ${reasons}`);
  }
}

/** the api's largest page. */
export const MAX_LISTENS_PER_PAGE = 1000;

/** one listen, as the stats need it. */
export interface ListenStat {
  /** listened_at, unix seconds. */
  at: number;
  /** the first credited artist. */
  artist: string;
  /** track length, when the scrobbler sent a believable one. */
  ms: number | null;
}

export interface ListenPage {
  /** newest first; listens without a listened_at are skipped. */
  listens: ListenStat[];
  /** listened_at of the account's first listen ever, when the api says. */
  firstListen: number | null;
}

/** longest track length believed; past this it is likely a whole album or a podcast's error. */
const MAX_TRACK_MS = 2 * 3_600_000;
/** longest artist name kept, so one odd scrobble cannot bloat the tally. */
const MAX_ARTIST = 200;

/**
 * up to `count` listens, newest first: the ones right after `minTs`, else right
 * before `maxTs`, else the latest. both bounds are exclusive.
 */
export async function fetchListens(range: { minTs?: number; maxTs?: number }, count: number): Promise<ListenPage> {
  const query = new URLSearchParams({ count: String(Math.min(count, MAX_LISTENS_PER_PAGE)) });
  if (range.minTs !== undefined) query.set("min_ts", String(range.minTs));
  else if (range.maxTs !== undefined) query.set("max_ts", String(range.maxTs));
  const payload = await getPayload(`/listens?${query}`);
  return {
    listens: (payload.listens ?? []).flatMap((l) =>
      l.listened_at ? [{ at: l.listened_at, artist: artistOf(l), ms: lengthOf(l) }] : []
    ),
    firstListen: typeof payload.oldest_listen_ts === "number" && payload.oldest_listen_ts > 0 ? payload.oldest_listen_ts : null,
  };
}

/** every listen the account has, all time. */
export async function fetchListenCount(): Promise<number> {
  const payload = (await getJson("/listen-count")) as { count?: unknown };
  if (typeof payload.count !== "number") throw new Error("listenbrainz /listen-count sent no count");
  return payload.count;
}

async function getListens(path: string): Promise<LbListen[]> {
  return (await getPayload(path)).listens ?? [];
}

async function getPayload(path: string): Promise<LbPayload> {
  return (await getJson(path)) as LbPayload;
}

async function getJson(path: string): Promise<unknown> {
  const res = await call(API + path);
  if (!res.ok) throw new ListenBrainzError(res.status === 404 ? "not-found" : "failed", `listenbrainz ${path} error ${res.status}`);
  const data = (await res.json()) as { payload?: unknown };
  return data.payload ?? {};
}

/** listenbrainz's largest page of stats. */
export const MAX_STATS_PER_PAGE = 1000;

/**
 * anyone's all-time top artists, most listened first. throws a
 * ListenBrainzError: not-found for no such user, no-stats when listenbrainz
 * has not worked theirs out yet.
 */
export async function fetchTopArtists(user: string): Promise<{ name: string; listens: number }[]> {
  const res = await call(`${ROOT}/stats/user/${encodeURIComponent(user)}/artists?range=all_time&count=${MAX_STATS_PER_PAGE}`);
  if (res.status === 204) throw new ListenBrainzError("no-stats", `listenbrainz has no stats for ${user} yet`);
  if (res.status === 404) throw new ListenBrainzError("not-found", `no listenbrainz user ${user}`);
  if (!res.ok) throw new ListenBrainzError("failed", `listenbrainz stats for ${user} error ${res.status}`);
  const data = (await res.json()) as { payload?: { artists?: { artist_name?: unknown; listen_count?: unknown }[] } };
  const artists: { name: string; listens: number }[] = [];
  for (const a of data.payload?.artists ?? []) {
    if (typeof a.artist_name === "string" && typeof a.listen_count === "number" && a.listen_count > 0) {
      artists.push({ name: a.artist_name.slice(0, MAX_ARTIST), listens: a.listen_count });
    }
  }
  return artists;
}

/**
 * one paced call. throws a ListenBrainzError when listenbrainz limits or
 * blocks the worker, or the slot is too far off; other statuses are the caller's.
 */
async function call(url: string): Promise<Response> {
  try {
    await pacer.slot(MAX_WAIT_MS);
  } catch (err) {
    if (err instanceof PacerBusy) throw new ListenBrainzError("rate-limited", `listenbrainz: ${err.message}`);
    throw err;
  }
  const res = await fetch(url, {
    headers: { "User-Agent": userAgent, Accept: "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

  // a spent window: hold every call until listenbrainz says it resets.
  const resetIn = Number(res.headers.get("X-RateLimit-Reset-In"));
  const spent = res.status === 429 || res.headers.get("X-RateLimit-Remaining") === "0";
  if (spent && Number.isFinite(resetIn) && resetIn > 0) pacer.holdUntil(Date.now() + resetIn * 1000);
  if (res.status === 429) {
    throw new ListenBrainzError("rate-limited", `listenbrainz rate limited${resetIn > 0 ? `, resets in ${resetIn}s` : ""}`);
  }

  // its bot check answers 200 with a "verifying your browser" page instead of json.
  if (res.ok && res.status !== 204 && !(res.headers.get("Content-Type") ?? "").includes("json")) {
    throw new ListenBrainzError("blocked", `listenbrainz sent ${res.headers.get("Content-Type") ?? "no content type"}, not json: likely its bot check`);
  }
  return res;
}

/** musicbrainz's name for the first artist, else the scrobbler's first, else its credit line. */
function artistOf(l: LbListen): string {
  const meta = l.track_metadata;
  const names = meta.additional_info?.artist_names;
  const candidates = [
    meta.mbid_mapping?.artists?.[0]?.artist_credit_name,
    Array.isArray(names) ? names[0] : undefined,
    meta.artist_name,
  ];
  for (const name of candidates) {
    if (typeof name === "string" && name.trim()) return name.trim().slice(0, MAX_ARTIST);
  }
  return "Unknown artist";
}

function lengthOf(l: LbListen): number | null {
  const info = l.track_metadata.additional_info;
  const ms =
    typeof info?.duration_ms === "number" ? info.duration_ms : typeof info?.duration === "number" ? info.duration * 1000 : NaN;
  return Number.isFinite(ms) && ms > 0 && ms <= MAX_TRACK_MS ? Math.round(ms) : null;
}

function toListen(l: LbListen): Listen {
  const meta = l.track_metadata;
  const mapping = meta.mbid_mapping;
  const recording = mapping?.recording_mbid;

  const origin = meta.additional_info?.origin_url;
  const url =
    (origin && /^https?:\/\//.test(origin) ? origin : null) ??
    (recording && UUID.test(recording) ? `https://musicbrainz.org/recording/${recording}` : null);

  const deezerUrl = mapping?.url_rels?.find((r) => DEEZER_TRACK.test(r.url))?.url;
  const deezerId = deezerUrl ? Number(DEEZER_TRACK.exec(deezerUrl)![1]) : null;

  const nowPlaying = l.playing_now === true;
  return {
    name: meta.track_name,
    artist: meta.artist_name,
    album: meta.release_name ?? "",
    url,
    nowPlaying,
    playedAt: !nowPlaying && l.listened_at ? new Date(l.listened_at * 1000).toISOString() : null,
    coverArt: coverOf(mapping?.caa_release_mbid, mapping?.caa_id),
    deezerId,
  };
}

/**
 * the release's 250px front cover. with the image's id, the archive.org file
 * that coverartarchive.org would redirect to: that host is musicbrainz's own,
 * and as slow as listenbrainz when their servers struggle.
 */
function coverOf(release: string | undefined, imageId: unknown): string | null {
  if (!release || !UUID.test(release)) return null;
  if (typeof imageId === "number" && Number.isSafeInteger(imageId) && imageId > 0) {
    return `https://archive.org/download/mbid-${release}/mbid-${release}-${imageId}_thumb250.jpg`;
  }
  return `https://coverartarchive.org/release/${release}/front-250`;
}

function reason(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
