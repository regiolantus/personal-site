// what /api/listening-hours sends the punchcard card (src/scripts/punchcard.ts).

export interface PunchcardResponse {
  /** listens per weekday and local hour: 7 rows, monday first, of 24 hours from midnight. */
  counts: number[][];
  /** 0–4 shade per cell, same shape, relative to the busiest hours. */
  levels: number[][];
  total: number;
  /** YYYY-MM-DD, local, of the first day counted; null with no listens (the card hides itself). */
  since: string | null;
  /** true when `since` is a full year back; false while the tally is still filling, or the account is younger. */
  fullYear: boolean;
  /** IANA zone of the hours, e.g. America/New_York. */
  timeZone: string;
  error?: string;
}
