// checks what the anki add-on pushes to POST /api/anki: the stats snapshot, each day's
// words, and the dates and counts they share.
import { MAX_DAY_WORDS, MAX_KANJI, MAX_STATS_ITEMS, type AnkiDay, type AnkiDayWord, type AnkiDeck, type AnkiKanji, type AnkiMissed, type AnkiStats, type AnkiWord } from "../types/anki";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** longest deck name or word field kept; the add-on cuts words at 100. */
const MAX_TEXT = 200;

/** the stats with only the fields the site uses, or why they were refused. */
export function parseStats(data: unknown): AnkiStats | string {
  const { reviews, seconds, days, since, busiest, retention, decks, words, stuck, newest, kanji } = fields(data);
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
  if (!cleanDecks) return `\`stats.decks\` must be at most ${MAX_STATS_ITEMS} decks with \`name\`, \`total\`, \`started\` and \`mature\`, and perhaps \`recent\``;
  const cleanWords = list(words, parseWord);
  if (!cleanWords) return `\`stats.words\` must be at most ${MAX_STATS_ITEMS} words with \`word\`, \`reading\`, \`meaning\` and \`lapses\``;

  // older add-ons send none of these; what is missing stays missing.
  const extra: Pick<AnkiStats, "stuck" | "newest" | "kanji"> = {};
  for (const [name, value] of Object.entries({ stuck, newest })) {
    if (value === undefined) continue;
    const clean = list(value, parseWord);
    if (!clean) return `\`stats.${name}\` must be words like \`stats.words\``;
    extra[name as "stuck" | "newest"] = clean;
  }
  if (kanji !== undefined) {
    const clean = parseKanji(kanji);
    if (!clean) return `\`stats.kanji\` needs \`chars\`, at most ${MAX_KANJI} kanji, and \`levels\`, a digit from 0 to 4 for each`;
    extra.kanji = clean;
  }

  return {
    reviews,
    seconds,
    days,
    since,
    busiest: best,
    retention: { reviews: kept.reviews, passed: kept.passed },
    decks: cleanDecks,
    words: cleanWords,
    ...extra,
  };
}

/** what a day says besides its counts, with only the fields sent; null when refused. */
export function parseDayWords(day: unknown): Pick<AnkiDay, "remembered" | "started" | "missed"> | null {
  const { remembered, started, missed } = fields(day);
  const clean: ReturnType<typeof parseDayWords> = {};
  if (remembered !== undefined) {
    if (!count(remembered) || remembered > 100) return null;
    clean.remembered = remembered;
  }
  if (started !== undefined) {
    const { count: total, words } = fields(started);
    const kept = list(words, parseDayWord, MAX_DAY_WORDS);
    if (!kept?.length || !count(total) || total < kept.length) return null;
    clean.started = { count: total, words: kept };
  }
  if (missed !== undefined) {
    const kept = list(missed, parseMissed, MAX_DAY_WORDS);
    if (!kept?.length) return null;
    clean.missed = kept;
  }
  return clean;
}

function parseDayWord(value: unknown): AnkiDayWord | null {
  const { word, meaning } = fields(value);
  return text(word) && word && text(meaning) ? { word, meaning } : null;
}

function parseMissed(value: unknown): AnkiMissed | null {
  const word = parseDayWord(value);
  const { times } = fields(value);
  return word && count(times) && times > 0 ? { ...word, times } : null;
}

function parseKanji(value: unknown): AnkiKanji | null {
  const { chars, levels } = fields(value);
  if (typeof chars !== "string" || typeof levels !== "string") return null;
  // no kanji here is outside the basic plane, so a string's length counts them.
  if (chars.length > MAX_KANJI || chars.length !== levels.length) return null;
  return /^[\u3400-\u4dbf\u4e00-\u9fff]*$/.test(chars) && /^[0-4]*$/.test(levels) ? { chars, levels } : null;
}

function parseDeck(value: unknown): AnkiDeck | null {
  const { name, total, started, mature, recent } = fields(value);
  if (!text(name) || !name || !count(total) || !count(started) || !count(mature)) return null;
  if (mature > started || started > total) return null;
  if (recent === undefined) return { name, total, started, mature };
  return count(recent) && recent <= started ? { name, total, started, mature, recent } : null;
}

function parseWord(value: unknown): AnkiWord | null {
  const { word, reading, meaning, lapses } = fields(value);
  if (!text(word) || !word || !text(reading) || !text(meaning) || !count(lapses)) return null;
  return { word, reading, meaning, lapses };
}

/** every item parsed; null when it is no list, too long, or any item is refused. */
function list<T>(value: unknown, parse: (item: unknown) => T | null, max = MAX_STATS_ITEMS): T[] | null {
  if (!Array.isArray(value) || value.length > max) return null;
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
