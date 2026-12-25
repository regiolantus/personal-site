// checks what the anki add-on pushes to POST /api/anki: the stats snapshot, and
// the dates and counts it shares with the days.
import { MAX_STATS_ITEMS, type AnkiDeck, type AnkiStats, type AnkiWord } from "../types/anki";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** longest deck name or word field kept; the add-on cuts words at 100. */
const MAX_TEXT = 200;

/** the stats with only the fields the site uses, or why they were refused. */
export function parseStats(data: unknown): AnkiStats | string {
  const { reviews, seconds, days, since, busiest, retention, decks, words } = fields(data);
  if (!count(reviews) || !count(seconds) || !count(days)) {
    return "`stats` needs whole numbers from 0 for `reviews`, `seconds` and `days`";
  }
  if (since !== null && !validDate(since)) return "`stats.since` must be a YYYY-MM-DD date or null";

  let best: AnkiStats["busiest"] = null;
  if (busiest !== null) {
    const day = fields(busiest);
    if (!validDate(day.date) || !count(day.reviews)) return "`stats.busiest` needs a `date` and `reviews`, or null";
    best = { date: day.date, reviews: day.reviews };
  }

  const kept = fields(retention);
  if (!count(kept.reviews) || !count(kept.passed) || kept.passed > kept.reviews) {
    return "`stats.retention` needs `reviews` and `passed`, at most as many";
  }

  const cleanDecks = list(decks, parseDeck);
  if (!cleanDecks) return `\`stats.decks\` must be at most ${MAX_STATS_ITEMS} decks with \`name\`, \`total\`, \`started\` and \`mature\``;
  const cleanWords = list(words, parseWord);
  if (!cleanWords) return `\`stats.words\` must be at most ${MAX_STATS_ITEMS} words with \`word\`, \`reading\`, \`meaning\` and \`lapses\``;

  return {
    reviews,
    seconds,
    days,
    since,
    busiest: best,
    retention: { reviews: kept.reviews, passed: kept.passed },
    decks: cleanDecks,
    words: cleanWords,
  };
}

function parseDeck(value: unknown): AnkiDeck | null {
  const { name, total, started, mature } = fields(value);
  if (!text(name) || !name || !count(total) || !count(started) || !count(mature)) return null;
  return mature <= started && started <= total ? { name, total, started, mature } : null;
}

function parseWord(value: unknown): AnkiWord | null {
  const { word, reading, meaning, lapses } = fields(value);
  if (!text(word) || !word || !text(reading) || !text(meaning) || !count(lapses)) return null;
  return { word, reading, meaning, lapses };
}

/** every item parsed; null when it is no list, too long, or any item is refused. */
function list<T>(value: unknown, parse: (item: unknown) => T | null): T[] | null {
  if (!Array.isArray(value) || value.length > MAX_STATS_ITEMS) return null;
  const items = value.map(parse);
  return items.includes(null) ? null : (items as T[]);
}

function fields(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function text(value: unknown): value is string {
  return typeof value === "string" && value.length <= MAX_TEXT;
}

export function validDate(value: unknown): value is string {
  // round-trips only for real calendar days (no 2026-02-30).
  return typeof value === "string" && DATE.test(value) && isoDay(Date.parse(value)) === value;
}

export function count(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

export function isoDay(ms: number): string {
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : "";
}
