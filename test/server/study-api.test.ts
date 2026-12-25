// /api/study: the stats the anki add-on pushes with its days (POST /api/anki),
// checked, stored as one snapshot, and read back for /study.
import { beforeEach, describe, expect, it } from "vitest";
import { POST } from "../../src/pages/api/anki";
import { ALL, GET } from "../../src/pages/api/study";
import { MAX_KANJI, MAX_STATS_ITEMS, type AnkiStats, type StudyResponse } from "../../src/types/anki";
import { call, freshEnv, quietErrors } from "../helpers/api";
import type { TestD1Database } from "../helpers/d1";

const TOKEN = "s3cret-anki-token";
let db: TestD1Database;

beforeEach(() => {
  db = freshEnv({ ANKI_TOKEN: TOKEN });
});

function stats(extra: Record<string, unknown> = {}): AnkiStats {
  return {
    reviews: 19_818,
    seconds: 164_350,
    days: 66,
    since: "2023-06-07",
    busiest: { date: "2023-06-29", reviews: 1_321 },
    retention: { reviews: 1_980, passed: 1_618 },
    decks: [{ name: "Japanese::N3", total: 2_139, started: 1_464, mature: 857 }],
    words: [{ word: "支給", reading: "しきゅう", meaning: "payment", lapses: 8 }],
    ...extra,
  };
}

function push(body: Record<string, unknown>) {
  return call(POST, "/api/anki", {
    method: "POST",
    body: { from: "2026-06-01", days: [], ...body },
    headers: { Authorization: `Bearer ${TOKEN}` },
  });
}

async function study(): Promise<{ res: Response; body: StudyResponse }> {
  const res = await call(GET, "/api/study");
  return { res, body: (await res.json()) as StudyResponse };
}

describe("stats in POST /api/anki", () => {
  it("are stored and read back", async () => {
    const before = Date.now();
    expect((await push({ stats: stats() })).status).toBe(200);
    const { res, body } = await study();
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=60");
    expect(body.stats).toEqual(stats());
    expect(body.pushedAt).toBeGreaterThanOrEqual(before);
  });

  it("replace the last snapshot", async () => {
    await push({ stats: stats() });
    await push({ stats: stats({ reviews: 20_000, words: [] }) });
    expect((await study()).body.stats).toEqual(stats({ reviews: 20_000, words: [] }));
    expect(db.rows("SELECT id FROM anki_stats")).toHaveLength(1);
  });

  it("are kept when an older add-on pushes days alone", async () => {
    await push({ stats: stats() });
    expect((await push({})).status).toBe(200);
    expect((await study()).body.stats).toEqual(stats());
  });

  it("may be from an empty collection", async () => {
    const empty = stats({ reviews: 0, seconds: 0, days: 0, since: null, busiest: null, retention: { reviews: 0, passed: 0 }, decks: [], words: [] });
    expect((await push({ stats: empty })).status).toBe(200);
    expect((await study()).body.stats).toEqual(empty);
  });

  it("keep the pace, extra word lists and kanji of newer add-ons", async () => {
    const newer = stats({
      decks: [{ ...stats().decks[0], recent: 210 }],
      stuck: [{ word: "重視", reading: "じゅうし", meaning: "importance", lapses: 6 }],
      newest: [],
      kanji: { chars: "支給未", levels: "410" },
    });
    expect((await push({ stats: newer })).status).toBe(200);
    expect((await study()).body.stats).toEqual(newer);
  });

  it("keep only the fields the site knows", async () => {
    await push({ stats: { ...stats(), profile: "secret", decks: [{ ...stats().decks[0], id: 7 }] } });
    expect((await study()).body.stats).toEqual(stats());
  });

  const deck = { name: "N3", total: 3, started: 2, mature: 1 };
  const word = { word: "猫", reading: "ねこ", meaning: "cat", lapses: 1 };
  it.each([
    ["null", null, "whole numbers"],
    ["a missing total", stats({ reviews: undefined }), "whole numbers"],
    ["negative seconds", stats({ seconds: -1 }), "whole numbers"],
    ["an impossible first day", stats({ since: "2023-02-30" }), "stats.since"],
    ["a busiest day with no date", stats({ busiest: { reviews: 3 } }), "stats.busiest"],
    ["more passed than reviewed", stats({ retention: { reviews: 1, passed: 2 } }), "stats.retention"],
    ["decks that are not a list", stats({ decks: {} }), "stats.decks"],
    ["a nameless deck", stats({ decks: [{ ...deck, name: "" }] }), "stats.decks"],
    ["more started than total", stats({ decks: [{ ...deck, started: 4 }] }), "stats.decks"],
    ["more mature than started", stats({ decks: [{ ...deck, mature: 3 }] }), "stats.decks"],
    ["too many decks", stats({ decks: Array(MAX_STATS_ITEMS + 1).fill(deck) }), "stats.decks"],
    ["more started lately than ever", stats({ decks: [{ ...deck, recent: 3 }] }), "stats.decks"],
    ["a stuck word with no meaning", stats({ stuck: [{ ...word, meaning: undefined }] }), "stats.stuck"],
    ["newest words that are not a list", stats({ newest: "猫" }), "stats.newest"],
    ["a kanji with no level", stats({ kanji: { chars: "支給", levels: "4" } }), "stats.kanji"],
    ["a level past 4", stats({ kanji: { chars: "支", levels: "5" } }), "stats.kanji"],
    ["kanji that are not kanji", stats({ kanji: { chars: "ab", levels: "11" } }), "stats.kanji"],
    ["too many kanji", stats({ kanji: { chars: "支".repeat(MAX_KANJI + 1), levels: "1".repeat(MAX_KANJI + 1) } }), "stats.kanji"],
    ["a word with no lapses", stats({ words: [{ ...word, lapses: undefined }] }), "stats.words"],
    ["an overlong meaning", stats({ words: [{ ...word, meaning: "x".repeat(201) }] }), "stats.words"],
  ])("are refused with 400 for %s, and nothing changes", async (_, bad, error) => {
    await push({ stats: stats(), days: [{ date: "2026-06-02", reviews: 9, seconds: 99 }] });
    const res = await push({ stats: bad });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toContain(error);
    expect((await study()).body.stats).toEqual(stats());
    expect(db.rows("SELECT reviews FROM anki_reviews")).toEqual([{ reviews: 9 }]);
  });

  it("roll back with the days when they cannot be stored", async () => {
    quietErrors();
    db.failOn(/anki_stats/);
    const res = await push({ stats: stats(), days: [{ date: "2026-06-02", reviews: 9, seconds: 99 }] });
    expect(res.status).toBe(500);
    expect(db.rows("SELECT * FROM anki_reviews")).toEqual([]);
  });
});

describe("GET /api/study", () => {
  it("is empty and uncached before the first push", async () => {
    const { res, body } = await study();
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(body).toEqual({ stats: null, pushedAt: null });
  });

  it("answers 500 when the database fails", async () => {
    quietErrors();
    db.failNext = new Error("D1_ERROR");
    const { res, body } = await study();
    expect(res.status).toBe(500);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(body.error).toBe("Could not load study stats");
  });

  it("answers other methods with 405", async () => {
    const res = await call(ALL, "/api/study", { method: "POST" });
    expect(res.status).toBe(405);
    expect(res.headers.get("Allow")).toBe("GET");
  });
});
