// anilist's graphql answers, for the tests of src/server/anilist.ts and the
// browser scripts that load it.

export const API = "https://graphql.anilist.co";

export interface RawOptions {
  at?: string;
  status?: string;
  progress?: string | null;
  type?: "ANIME" | "MANGA";
  format?: string | null;
  english?: string | null;
  romaji?: string;
  episodes?: number | null;
  chapters?: number | null;
  image?: string | null;
  thumb?: string | null;
  url?: string | null;
}

/** one ListActivity as anilist's graphql api answers it. */
export function raw(o: RawOptions = {}) {
  return {
    createdAt: Math.floor(Date.parse(o.at ?? "2026-12-04T01:30:41Z") / 1000),
    status: o.status ?? "watched episode",
    progress: o.progress === undefined ? "1 - 2" : o.progress,
    media: {
      type: o.type ?? "ANIME",
      format: o.format === undefined ? "TV" : o.format,
      siteUrl: o.url === undefined ? "https://anilist.co/anime/99420" : o.url,
      episodes: o.episodes === undefined ? 12 : o.episodes,
      chapters: o.chapters === undefined ? null : o.chapters,
      title: { english: o.english === undefined ? "Girls' Last Tour" : o.english, romaji: o.romaji ?? "Shoujo Shuumatsu Ryokou" },
      coverImage: {
        large: o.image === undefined ? "https://s4.anilist.co/cover.png" : o.image,
        medium: o.thumb === undefined ? "https://s4.anilist.co/thumb.png" : o.thumb,
      },
    },
  };
}

export function page(activities: unknown[], hasNextPage = false) {
  return { data: { Page: { pageInfo: { hasNextPage }, activities } } };
}
