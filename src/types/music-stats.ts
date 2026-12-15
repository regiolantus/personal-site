// what /api/music-stats sends the /music page (src/scripts/music-stats.ts).

export interface MusicStatsResponse {
  /** YYYY-MM-DD, local, of the first day counted; null with no listens (the page hides the stats). */
  since: string | null;
  /** true when `since` is a full year back; false while the tally is still filling, or the account is younger. */
  fullYear: boolean;
  /** IANA zone of the days and months, e.g. America/New_York. */
  timeZone: string;
  /** listens since `since`. */
  total: number;
  /** estimated hours of music in those listens, from the track lengths known; null when none are. */
  hours: number | null;
  /** listens per day since `since`, today included, to one decimal. */
  dailyAverage: number;
  /** days since `since` with at least one listen, and all days since then. */
  activeDays: number;
  days: number;
  /** the longest run of days in a row with listens; null with none. dates are YYYY-MM-DD. */
  longestStreak: { days: number; start: string; end: string } | null;
  /** days in a row with listens up to today, or up to yesterday while today has none yet. */
  currentStreak: number;
  /** the day with the most listens; null with none. */
  busiestDay: { date: string; listens: number } | null;
  /** listens per local month, oldest first, up to this month (counted so far); at most 12. YYYY-MM. */
  months: { month: string; listens: number }[];
  /** the most listened artists, most first. */
  topArtists: { name: string; listens: number }[];
  /** distinct artists since `since`. */
  artists: number;
  /**
   * the top artists over shorter windows (the last `days` days and today so
   * far), shortest first, for the period menu; only windows shorter than the
   * days counted, so none repeats `topArtists`.
   */
  artistPeriods: { days: number; artists: number; top: { name: string; listens: number }[] }[];
  /** every listen the account has, and the day of the first; null until a sync learns them. */
  allTime: { listens: number; since: string } | null;
  error?: string;
}
