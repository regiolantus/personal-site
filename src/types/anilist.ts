// shapes shared by /api/anilist-recent and the browser script drawing the card
// (src/scripts/anilist-recent.ts). the heatmap route answers a HeatmapResponse.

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

export interface AnilistRecentResponse {
  /** null when there has been no list update in the last year (the card hides). */
  activity: AnilistActivity | null;
  error?: string;
}
