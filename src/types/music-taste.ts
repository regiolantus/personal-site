// what /api/music-taste sends the taste comparison on /music (src/scripts/taste-compare.ts).

export interface MusicTasteResponse {
  /** my most listened artists over the last year, most first; empty when the tally has none. */
  artists: { name: string; listens: number }[];
  error?: string;
}

/** why a visitor's artists could not be compared, for the words the page shows. */
export type ListenerProblem = "bad-name" | "not-found" | "no-stats" | "no-listens" | "rate-limited" | "blocked" | "failed";

/** what /api/listener-artists sends: a listenbrainz user's all-time top artists, or why not. */
export interface ListenerArtistsResponse {
  user: string;
  /** most listened first; empty with a problem. */
  artists: { name: string; listens: number }[];
  problem?: ListenerProblem;
}
