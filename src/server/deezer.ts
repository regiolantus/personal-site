// finds songs on deezer for 30-second previews and album art. public api, no key.
// docs: https://developers.deezer.com/api
// preview urls are signed and expire in about 15 minutes: store the track id, and get a
// fresh url when a visitor presses play (see /api/preview).

const API = "https://api.deezer.com";

export interface DeezerMatch {
  id: number;
  /** deezer page for the song. */
  link: string;
  cover: string | null;
}

interface DeezerTrack {
  id: number;
  title: string;
  title_short?: string;
  link: string;
  preview?: string;
  artist?: { name: string };
  album?: { cover_medium?: string };
}

interface DeezerError {
  error?: { type?: string; message?: string; code?: number };
}

/** deezer's "no data" error code, returned for unknown track ids. */
const NOT_FOUND = 800;

/**
 * best deezer match with a preview, or null when nothing matches closely.
 * a wrong song is worse than none, so artist and title must both match.
 * throws on network or api errors, so callers can tell "no match" from "try later".
 */
export async function findTrack(artist: string, title: string): Promise<DeezerMatch | null> {
  const url = new URL(`${API}/search`);
  url.search = new URLSearchParams({ q: `${artist} ${stripExtras(title)}`, limit: "10" }).toString();

  const { data = [] } = await get<{ data?: DeezerTrack[] }>(url);
  const wantArtist = normalize(artist);
  const wantTitle = normalize(title);
  const candidates = data.filter(
    (t) => t.preview && artistMatches(normalize(t.artist?.name ?? ""), wantArtist)
  );
  const titles = (t: DeezerTrack) => [normalize(t.title_short ?? ""), normalize(t.title)];
  const track =
    candidates.find((t) => titles(t).includes(wantTitle)) ??
    candidates.find((t) => titles(t).some((found) => titleMatches(found, wantTitle)));
  return track ? toMatch(track) : null;
}

/** one track by id, or null if deezer has no such track or no preview for it. */
export async function getTrack(id: number): Promise<(DeezerMatch & { preview: string }) | null> {
  const track = await get<DeezerTrack>(new URL(`${API}/track/${id}`), true);
  if (!track?.preview) return null;
  return { ...toMatch(track), preview: track.preview };
}

/** deezer answers errors with status 200 and an error object. */
async function get<T>(url: URL, allowNotFound = false): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`deezer error ${res.status}`);
  const data = (await res.json()) as T & DeezerError;
  if (data.error) {
    if (allowNotFound && data.error.code === NOT_FOUND) return null as T;
    throw new Error(`deezer error ${data.error.code}: ${data.error.message}`);
  }
  return data;
}

function toMatch(t: DeezerTrack): DeezerMatch {
  return { id: t.id, link: t.link, cover: t.album?.cover_medium ?? null };
}

/** drops "(feat. x)", "[live]" and " - remastered 2011" style suffixes. */
function stripExtras(s: string): string {
  const stripped = s
    .replace(/\s*[([][^)\]]*[)\]]/g, "")
    .replace(/\s+-\s+.*$/, "")
    .trim();
  return stripped || s;
}

/** lowercase letters and digits only, any script, accents removed. */
function normalize(s: string): string {
  return stripExtras(s)
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

// "a and b" in the listen vs "a" on deezer (or the reverse): either may contain the other.
function artistMatches(found: string, want: string): boolean {
  return !!found && !!want && (found.includes(want) || want.includes(found));
}

function titleMatches(found: string, want: string): boolean {
  return !!found && !!want && (found.startsWith(want) || want.startsWith(found));
}
