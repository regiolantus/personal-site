// the time zone the music stats are shown in, and fast conversion of utc hours
// into it. shared by /api/listening-hours and /api/music-stats.

/** the hours are shown in the time zone of src/components/LocalTime.astro. */
export const TIME_ZONE = "America/New_York";
export const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;

const partsFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  hourCycle: "h23",
});

/** hours between utc and TIME_ZONE at `ms`, e.g. -5 in winter. */
function offsetHours(ms: number): number {
  const p = Object.fromEntries(partsFmt.formatToParts(ms).map((x) => [x.type, Number(x.value)]));
  return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour) - ms) / HOUR_MS);
}

/**
 * offset per utc day, null on the two days a year it changes. a day's offset
 * never changes, so the isolate keeps them: Intl is slow next to the thousands
 * of hours in a year.
 */
const dayOffsets = new Map<number, number | null>();

export interface LocalHour {
  /** 0 = monday. */
  weekday: number;
  hourOfDay: number;
  /** the local calendar day, counted in days since 1970-01-01; see dayString. */
  day: number;
}

/** local weekday, hour and day for an hour's utc start. */
export function localHour(ms: number): LocalHour {
  const day = Math.floor(ms / DAY_MS);
  let offset = dayOffsets.get(day);
  if (offset === undefined) {
    const first = offsetHours(day * DAY_MS);
    offset = first === offsetHours((day + 1) * DAY_MS - HOUR_MS) ? first : null;
    dayOffsets.set(day, offset);
  }
  const local = ms + (offset ?? offsetHours(ms)) * HOUR_MS;
  const localDay = Math.floor(local / DAY_MS);
  return {
    // 1970-01-01 was a thursday.
    weekday: (localDay + 3) % 7,
    hourOfDay: Math.floor((local - localDay * DAY_MS) / HOUR_MS),
    day: localDay,
  };
}

/** YYYY-MM-DD for a day from localHour. */
export function dayString(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

/** YYYY-MM-DD in TIME_ZONE. */
export function localDate(ms: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE }).format(ms);
}
