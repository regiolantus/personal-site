// latest listen, and listen times, from listenbrainz. public api, no token needed to read.
// docs: https://listenbrainz.readthedocs.io/en/latest/users/api/core.html

export const LISTENBRAINZ_USER = "regiolantus";
export const LISTENBRAINZ_PROFILE = `https://listenbrainz.org/user/${LISTENBRAINZ_USER}/`;

const API = `https://api.listenbrainz.org/1/user/${LISTENBRAINZ_USER}`;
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
    additional_info?: { origin_url?: string };
    mbid_mapping?: {
      recording_mbid?: string;
      caa_release_mbid?: string;
      url_rels?: { type: string; url: string }[];
    };
  };
}

/**
 * the song playing now, else the last one listened to; null with no listens.
 * throws only when neither endpoint answers.
 */
export async function fetchLatestListen(): Promise<Listen | null> {
  const [playing, recent] = await Promise.allSettled([
    getListens("/playing-now"),
    getListens("/listens?count=1"),
  ]);
  if (playing.status === "rejected" && recent.status === "rejected") {
    throw new Error(`listenbrainz unreachable: ${reason(playing.reason)}; ${reason(recent.reason)}`);
  }

  const listen =
    (playing.status === "fulfilled" ? playing.value[0] : undefined) ??
    (recent.status === "fulfilled" ? recent.value[0] : undefined);
  return listen ? toListen(listen) : null;
}

/** the api's largest page. */
export const MAX_LISTENS_PER_PAGE = 1000;

/**
 * listened_at (unix seconds) of up to `count` listens, newest first: the ones
 * right after `minTs`, else right before `maxTs`, else the latest. both bounds are exclusive.
 */
export async function fetchListenTimes(
  range: { minTs?: number; maxTs?: number },
  count: number
): Promise<number[]> {
  const query = new URLSearchParams({ count: String(Math.min(count, MAX_LISTENS_PER_PAGE)) });
  if (range.minTs !== undefined) query.set("min_ts", String(range.minTs));
  else if (range.maxTs !== undefined) query.set("max_ts", String(range.maxTs));
  const listens = await getListens(`/listens?${query}`);
  return listens.flatMap((l) => (l.listened_at ? [l.listened_at] : []));
}

async function getListens(path: string): Promise<LbListen[]> {
  const res = await fetch(API + path, { headers: { "User-Agent": "personal-site" } });
  if (!res.ok) {
    // 429: listenbrainz limits each ip, and workers share their outgoing ips.
    const reset = res.headers.get("X-RateLimit-Reset-In");
    const limited = res.status === 429 && reset ? ` (rate limited, resets in ${reset}s)` : "";
    throw new Error(`listenbrainz ${path} error ${res.status}${limited}`);
  }
  const data = (await res.json()) as { payload?: { listens?: LbListen[] } };
  return data.payload?.listens ?? [];
}

function toListen(l: LbListen): Listen {
  const meta = l.track_metadata;
  const mapping = meta.mbid_mapping;
  const recording = mapping?.recording_mbid;
  const release = mapping?.caa_release_mbid;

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
    coverArt:
      release && UUID.test(release) ? `https://coverartarchive.org/release/${release}/front-250` : null,
    deezerId,
  };
}

function reason(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
