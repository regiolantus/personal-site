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
}

/** most days one push may carry. */
export const MAX_PUSH_DAYS = 800;
