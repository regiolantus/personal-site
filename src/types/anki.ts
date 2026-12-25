// what the anki add-on (https://github.com/regiolantus/anki-site-stats) sends to POST /api/anki.

export interface AnkiDay {
  /** YYYY-MM-DD in anki's calendar. */
  date: string;
  reviews: number;
  seconds: number;
}

export interface AnkiPush {
  /** first day the push covers: stored days from here on are replaced by `days`. */
  from: string;
  /** days with at least one review, from `from` on; missing days had none. */
  days: AnkiDay[];
  /** left out by add-ons from before /study. */
  stats?: AnkiStats;
}

/** a snapshot of the whole collection; each push replaces the last. */
export interface AnkiStats {
  /** over the whole review log. */
  reviews: number;
  seconds: number;
  /** days with at least one review. */
  days: number;
  /** YYYY-MM-DD of the first review; null when there are none. */
  since: string | null;
  busiest: { date: string; reviews: number } | null;
  /** answers to cards due for review in the last year, and how many were remembered. */
  retention: { reviews: number; passed: number };
  /** the decks named in the add-on's config, in its order. */
  decks: AnkiDeck[];
  /** the words forgotten most often, most first. */
  words: AnkiWord[];
}

export interface AnkiDeck {
  /** full name, "Parent::Child". */
  name: string;
  /** cards in the deck; `started` are no longer new, `mature` of those wait 21+ days between reviews. */
  total: number;
  started: number;
  mature: number;
}

export interface AnkiWord {
  word: string;
  /** may be empty, like `meaning`. */
  reading: string;
  meaning: string;
  /** times forgotten after being learned. */
  lapses: number;
}

/** GET /api/study. */
export interface StudyResponse {
  /** null before the first push that carries stats (the page hides them). */
  stats: AnkiStats | null;
  /** unix ms of that push. */
  pushedAt: number | null;
  error?: string;
}

/** most days one push may carry. */
export const MAX_PUSH_DAYS = 800;
/** most decks, and most words, its stats may carry. */
export const MAX_STATS_ITEMS = 50;
