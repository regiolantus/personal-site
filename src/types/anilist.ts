// the latest-update card's view of one anilist update, made by src/server/anilist.ts
// and drawn by src/scripts/anilist-recent.ts.

export interface AnilistActivity {
  /** what happened, in my words for the card: "Watched episodes 3–5", "Finished". */
  action: string;
  /** ISO time of the update. */
  createdAt: string;
  /** english title when anilist has one, else romaji. */
  title: string;
  /** "TV · 12 episodes", "Manga", "Movie"; empty when anilist knows neither. */
  details: string;
  /** the title's anilist page, or null. */
  url: string | null;
  /** cover art url, or null. */
  image: string | null;
}
