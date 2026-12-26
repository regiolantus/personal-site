// shapes shared by the heatmap api routes (/api/github-activity, /api/anki)
// and the browser script drawing them (src/scripts/heatmap.ts).

export interface HeatmapDay {
  /** YYYY-MM-DD, in the source's own calendar (no time zone shift). */
  date: string;
  count: number;
  /** 0–4 shade for the day, relative to the year's busiest days. */
  level: number;
  /** time spent that day, when the source tracks it. */
  minutes?: number;
  /** what the day was spent on, shown with its cover in the tooltip, when the source tracks it. */
  items?: HeatmapItem[];
  /** a line over the items, saying what they are. */
  about?: string;
  /** put each note beside its title, as with a word and its meaning, not under it. */
  inline?: boolean;
  /** items the day had beyond the ones in `items`. */
  more?: number;
  /** a short extra for the tooltip's first line, e.g. "84% remembered". */
  note?: string;
}

export interface HeatmapItem {
  title: string;
  /** a small https cover, or null when there is none; left out by items that never have one, like words. */
  image?: string | null;
  /** a short line under the title, e.g. "3 episodes · Finished"; several take a line each. */
  note?: string | string[];
  /** the title's language, when it isn't english. */
  lang?: string;
}

export interface HeatmapResponse {
  /** oldest first; empty when there is nothing to show (the card hides itself). */
  days: HeatmapDay[];
  total: number;
  /** extra summary lines after "Active on … · Busiest: …", e.g. a streak. */
  highlights?: string[];
  error?: string;
}
