// anime and manga from anilist's public graphql api: a year of my list updates
// ("watched episode 3 - 5"), read without a token, and shaped for the home page
// heatmap and latest-update card. no workers runtime here: the browser runs it
// (src/scripts/anilist-year.ts), since anilist blocks requests from cloudflare's
// workers, and components import ANILIST_PROFILE from it.
//
// anilist's own activity history only reaches back a few weeks, so the heatmap
// is built from the list updates themselves.
import type { AnilistActivity } from "../types/anilist";
import type { HeatmapDay, HeatmapItem, HeatmapResponse } from "../types/heatmap";

export const ANILIST_USER = "regiolantus";
/** the account's numeric id: activities are filtered by it, and it survives a rename. */
export const ANILIST_USER_ID = 160590;
export const ANILIST_PROFILE = `https://anilist.co/user/${ANILIST_USER}`;

const API = "https://graphql.anilist.co";
const PER_PAGE = 50;
/** a year of list updates is a few hundred at most; never page past this. */
const MAX_PAGES = 10;
/** days the heatmap shows, ending today. */
export const WINDOW_DAYS = 365;
export const DAY_MS = 86_400_000;
/** days are counted in the time zone of src/components/LocalTime.astro. */
const TIME_ZONE = "America/New_York";

const QUERY = `query ($userId: Int, $since: Int, $page: Int, $perPage: Int) {
  Page(page: $page, perPage: $perPage) {
    pageInfo { hasNextPage }
    activities(userId: $userId, type: MEDIA_LIST, createdAt_greater: $since, sort: ID_DESC) {
      ... on ListActivity {
        createdAt
        status
        progress
        media {
          type
          format
          siteUrl
          episodes
          chapters
          title { english romaji }
          coverImage { large medium }
        }
      }
    }
  }
}`;

/** one list update, as read from anilist. */
export interface ListUpdate {
  /** ms since the epoch. */
  at: number;
  /** anilist's lowercase wording: "watched episode", "completed", "plans to read". */
  status: string;
  /** "3 - 5", "5", or null. */
  progress: string | null;
  type: "ANIME" | "MANGA";
  format: string | null;
  title: string;
  url: string | null;
  image: string | null;
  /** the cover at 100px wide, for the heatmap's tooltip. */
  thumb: string | null;
  episodes: number | null;
  chapters: number | null;
}

export interface AnilistYear {
  heatmap: HeatmapResponse;
  recent: AnilistActivity | null;
}

/** my list updates since `sinceMs`, newest first. throws when anilist cannot be read. */
export async function fetchListUpdates(sinceMs: number): Promise<ListUpdate[]> {
  const updates: ListUpdate[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const res = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        query: QUERY,
        variables: { userId: ANILIST_USER_ID, since: Math.floor(sinceMs / 1000), page, perPage: PER_PAGE },
      }),
    });
    // the start of the body says who refused and why: anilist answers a block,
    // an outage or a rate limit as a graphql error.
    if (!res.ok) throw new Error(`anilist error ${res.status}: ${(await res.text().catch(() => "")).slice(0, 160)}`);
    const body = (await res.json()) as RawBody;
    if (body.errors?.length) throw new Error(`anilist error: ${body.errors[0].message ?? "unknown"}`);
    const data = body.data?.Page;
    if (!data || !Array.isArray(data.activities)) throw new Error("anilist: no activities in the answer");

    for (const raw of data.activities) {
      const update = parseUpdate(raw);
      if (update) updates.push(update);
    }
    if (!data.pageInfo?.hasNextPage) break;
  }
  return updates;
}

/** one anime on one day of the heatmap. */
interface DayShow {
  title: string;
  image: string | null;
  episodes: number;
  finished: boolean;
}

/** every day of the window ending at `now`, with episodes watched; empty when nothing was updated. */
export function toHeatmap(updates: ListUpdate[], now: number): HeatmapResponse {
  if (updates.length === 0) return { days: [], total: 0 };

  const episodes = new Map<string, number>();
  const shows = new Map<string, Map<string, DayShow>>();
  /** the entry of `u`'s anime on its day; several updates in a day share one. */
  const showOf = (u: ListUpdate): DayShow => {
    const day = localDay(u.at);
    const onDay = shows.get(day) ?? new Map<string, DayShow>();
    shows.set(day, onDay);
    // seasons can share a title, but not a page.
    const key = u.url ?? u.title;
    const show = onDay.get(key) ?? { title: u.title, image: u.thumb, episodes: 0, finished: false };
    onDay.set(key, show);
    return show;
  };
  let chapters = 0;
  let finished = 0;
  for (const u of updates) {
    const count = progressCount(u.progress);
    if (u.type === "ANIME" && /^(re)?watched episode$/.test(u.status)) {
      const day = localDay(u.at);
      episodes.set(day, (episodes.get(day) ?? 0) + count);
      showOf(u).episodes += count;
    } else if (u.type === "MANGA" && /^(re)?read chapter$/.test(u.status)) {
      chapters += count;
    } else if (u.status === "completed") {
      finished++;
      // anilist logs a last episode, or a movie, only as "completed".
      if (u.type === "ANIME") showOf(u).finished = true;
    }
  }

  const thresholds = quartiles([...episodes.values()]);
  const end = Date.parse(`${localDay(now)}T00:00:00Z`);
  const days: HeatmapDay[] = [];
  for (let i = WINDOW_DAYS - 1; i >= 0; i--) {
    const date = new Date(end - i * DAY_MS).toISOString().slice(0, 10);
    const count = episodes.get(date) ?? 0;
    const day: HeatmapDay = { date, count, level: count === 0 ? 0 : 1 + thresholds.filter((t) => count > t).length };
    const watched = shows.get(date);
    if (watched) day.items = toItems([...watched.values()]);
    days.push(day);
  }

  const highlights: string[] = [];
  if (finished > 0) highlights.push(`Finished ${finished} title${finished === 1 ? "" : "s"}`);
  if (chapters > 0) highlights.push(`${chapters.toLocaleString("en-US")} manga chapter${chapters === 1 ? "" : "s"} read`);

  return { days, total: days.reduce((sum, d) => sum + d.count, 0), highlights };
}

/** a day's anime for its tooltip. the day's own count already covers a lone show's episodes. */
function toItems(shows: DayShow[]): HeatmapItem[] {
  return shows.map(({ title, image, episodes, finished }) => {
    const note: string[] = [];
    if (shows.length > 1 && episodes > 0) note.push(`${episodes} episode${episodes === 1 ? "" : "s"}`);
    if (finished) note.push("Finished");
    return { title, image, ...(note.length > 0 && { note: note.join(" · ") }) };
  });
}

/** the card's view of one update. */
export function toActivity(u: ListUpdate): AnilistActivity {
  return {
    action: describeAction(u.status, u.progress),
    createdAt: new Date(u.at).toISOString(),
    title: u.title,
    details: describeMedia(u),
    url: u.url,
    image: u.image,
  };
}

// --- parsing -----------------------------------------------------------------

interface RawBody {
  data?: { Page?: { pageInfo?: { hasNextPage?: boolean }; activities?: unknown[] } };
  errors?: { message?: string }[];
}

interface RawActivity {
  createdAt?: unknown;
  status?: unknown;
  progress?: unknown;
  media?: {
    type?: unknown;
    format?: unknown;
    siteUrl?: unknown;
    episodes?: unknown;
    chapters?: unknown;
    title?: { english?: unknown; romaji?: unknown };
    coverImage?: { large?: unknown; medium?: unknown };
  } | null;
}

function parseUpdate(value: unknown): ListUpdate | null {
  const raw = (value ?? {}) as RawActivity;
  const media = raw.media;
  const title = text(media?.title?.english) ?? text(media?.title?.romaji);
  // anything but a list activity (they are filtered out, but the union allows them) has no media.
  if (!media || !title || typeof raw.createdAt !== "number" || typeof raw.status !== "string") return null;
  if (media.type !== "ANIME" && media.type !== "MANGA") return null;
  return {
    at: raw.createdAt * 1000,
    status: raw.status.trim().toLowerCase(),
    progress: text(raw.progress),
    type: media.type,
    format: text(media.format),
    title,
    url: https(media.siteUrl),
    image: https(media.coverImage?.large),
    thumb: https(media.coverImage?.medium),
    episodes: positive(media.episodes),
    chapters: positive(media.chapters),
  };
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function https(value: unknown): string | null {
  return typeof value === "string" && /^https:\/\//.test(value) ? value : null;
}

function positive(value: unknown): number | null {
  return Number.isSafeInteger(value) && (value as number) > 0 ? (value as number) : null;
}

/** "3 - 5" is three episodes; "5" is one; anything else counts once. */
function progressCount(progress: string | null): number {
  const range = progressRange(progress);
  return range ? range[1] - range[0] + 1 : 1;
}

function progressRange(progress: string | null): [number, number] | null {
  const m = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(progress ?? "");
  if (!m) return null;
  const from = Number(m[1]);
  const to = m[2] === undefined ? from : Number(m[2]);
  return to >= from ? [from, to] : null;
}

const ACTIONS: Record<string, string> = {
  completed: "Finished",
  "plans to watch": "Planning to watch",
  "plans to read": "Planning to read",
  "paused watching": "Paused",
  "paused reading": "Paused",
  dropped: "Dropped",
};

/** "watched episode" + "3 - 5" → "Watched episodes 3–5". */
function describeAction(status: string, progress: string | null): string {
  const m = /^((?:re)?(?:watched|read)) (episode|chapter)$/.exec(status);
  if (m) {
    const verb = capitalize(m[1]);
    const range = progressRange(progress);
    if (!range) return `${verb} ${m[2]}`;
    const [from, to] = range;
    return from === to ? `${verb} ${m[2]} ${from}` : `${verb} ${m[2]}s ${from}–${to}`;
  }
  return ACTIONS[status] ?? capitalize(status);
}

const FORMATS: Record<string, string> = {
  TV: "TV",
  TV_SHORT: "TV short",
  MOVIE: "Movie",
  SPECIAL: "Special",
  OVA: "OVA",
  ONA: "ONA",
  MUSIC: "Music video",
  MANGA: "Manga",
  NOVEL: "Light novel",
  ONE_SHOT: "One shot",
};

/** "TV · 12 episodes", "Manga", "Movie". */
function describeMedia(u: ListUpdate): string {
  const parts: string[] = [];
  const format = u.format ? FORMATS[u.format] : undefined;
  if (format) parts.push(format);
  const count = u.type === "ANIME" ? u.episodes : u.chapters;
  // a single-episode movie needs no "1 episode".
  if (count && !(u.format === "MOVIE" && count === 1)) {
    const noun = u.type === "ANIME" ? "episode" : "chapter";
    parts.push(`${count.toLocaleString("en-US")} ${noun}${count === 1 ? "" : "s"}`);
  }
  return parts.join(" · ");
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** YYYY-MM-DD of `ms` on the wall calendar of TIME_ZONE. */
function localDay(ms: number): string {
  // en-CA formats dates as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(ms);
}

/** 25th, 50th and 75th percentile of the busy days, so levels 1–4 split them evenly (as in /api/anki). */
function quartiles(counts: number[]): number[] {
  const sorted = counts.filter((c) => c > 0).sort((a, b) => a - b);
  return [0.25, 0.5, 0.75].map((q) => sorted[Math.floor(q * (sorted.length - 1))]);
}
