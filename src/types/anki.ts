// what the anki add-on (https://github.com/regiolantus/anki-site-stats) sends to POST /api/anki.

export interface AnkiDay {
  /** YYYY-MM-DD in anki's calendar. */
  date: string;
  reviews: number;
  seconds: number;
  /** percent of the cards due that day that were remembered. this and what follows is left out by older add-ons. */
  remembered?: number;
  /** left out when the day had no new words. */
  started?: AnkiStarted;
  /** the words forgotten most that day, most first; only on days with no new words. */
  missed?: AnkiMissed[];
}

/** a day's new words: how many, and the first few. */
export interface AnkiStarted {
  count: number;
  words: AnkiDayWord[];
}

export interface AnkiDayWord {
  word: string;
  /** may be empty. */
  meaning: string;
}

export interface AnkiMissed extends AnkiDayWord {
  /** times answered "Again" that day. */
  times: number;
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
  /** the words forgotten most often, most first; not yet mature, from add-ons that send `stuck`. */
  words: AnkiWord[];
  /** words forgotten often that are now mature. this and what follows is left out by older add-ons. */
  stuck?: AnkiWord[];
  /** the words started last, newest first. */
  newest?: AnkiWord[];
  kanji?: AnkiKanji;
}

/** every kanji in the decks' words, in the order started, then the ones not started. */
export interface AnkiKanji {
  chars: string;
  /** a digit per kanji: 0 not started, 1 to 4 an interval under 7, 21 and 90 days, and 90 or more. */
  levels: string;
}

export interface AnkiDeck {
  /** full name, "Parent::Child". */
  name: string;
  /** cards in the deck; `started` are no longer new, `mature` of those wait 21+ days between reviews. */
  total: number;
  started: number;
  mature: number;
  /** of `started`, first answered in the last 30 days; left out by older add-ons. */
  recent?: number;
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
/** most words each of its days may carry; the tooltip shows as many. */
export const MAX_DAY_WORDS = 3;
/** most decks, and most words, its stats may carry. */
export const MAX_STATS_ITEMS = 50;
/** most kanji they may carry; japanese has 2136 in everyday use. */
export const MAX_KANJI = 3000;
/** days `AnkiDeck.recent` covers. */
export const PACE_DAYS = 30;
