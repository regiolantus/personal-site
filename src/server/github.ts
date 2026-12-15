// a year of github contributions, read from the public contributions calendar
// that github's profile page loads. no token needed; it counts what the profile
// shows (private contributions too, if the profile is set to show them).
import { userAgent } from "../site";
import type { HeatmapDay } from "../types/heatmap";

export const GITHUB_USER = "regiolantus";
export const GITHUB_PROFILE = `https://github.com/${GITHUB_USER}`;

const CALENDAR = `https://github.com/users/${GITHUB_USER}/contributions`;

const CELL = /<td\b[^>]*\bdata-date="[^"]*"[^>]*>/g;
const TOOLTIP = /<tool-tip\b[^>]*\bfor="([^"]+)"[^>]*>([^<]*)<\/tool-tip>/g;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** every day github's calendar shows, oldest first. throws when it cannot be read. */
export async function fetchContributions(): Promise<HeatmapDay[]> {
  const res = await fetch(CALENDAR, {
    headers: { "User-Agent": userAgent, Accept: "text/html" },
  });
  if (!res.ok) throw new Error(`github contributions error ${res.status}`);
  const days = parseCalendar(await res.text());
  if (days.length === 0) throw new Error("github contributions: no days found");
  return days;
}

function parseCalendar(html: string): HeatmapDay[] {
  // tooltips hold the counts ("3 contributions on May 2nd."), keyed by cell id.
  const counts = new Map<string, number>();
  for (const [, id, text] of html.matchAll(TOOLTIP)) {
    const n = /^\s*([\d,]+)\s+contributions?\b/.exec(text);
    counts.set(id, n ? Number(n[1].replaceAll(",", "")) : 0);
  }

  const days: HeatmapDay[] = [];
  for (const [tag] of html.matchAll(CELL)) {
    const date = attr(tag, "data-date");
    const id = attr(tag, "id");
    const level = Number(attr(tag, "data-level"));
    if (!date || !DATE.test(date)) continue;
    days.push({
      date,
      count: (id && counts.get(id)) || 0,
      level: Number.isInteger(level) && level >= 0 && level <= 4 ? level : 0,
    });
  }
  // the calendar is a table, so cells come row by row (weekday), not by date.
  return days.sort((a, b) => a.date.localeCompare(b.date));
}

function attr(tag: string, name: string): string | null {
  return new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1] ?? null;
}
