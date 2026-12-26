// /api/anki: the add-on's authenticated push that updates the review heatmap,
// and the heatmap the home page reads back (levels, window, streak, totals).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ALL, GET, POST } from "../../src/pages/api/anki";
import { MAX_DAY_WORDS, MAX_PUSH_DAYS, type AnkiDay } from "../../src/types/anki";
import type { HeatmapResponse } from "../../src/types/heatmap";
import { call, freshEnv, quietErrors } from "../helpers/api";
import { env } from "../helpers/cloudflare-workers";
import type { TestD1Database } from "../helpers/d1";

const TOKEN = "s3cret-anki-token";
const TODAY = "2026-06-15";
const DAY_MS = 86_400_000;

let db: TestD1Database;

beforeEach(() => {
  db = freshEnv({ ANKI_TOKEN: TOKEN });
  // noon utc, so "today" is TODAY whatever the machine's zone.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${TODAY}T12:00:00Z`) });
});

afterEach(() => {
  vi.useRealTimers();
});

/** YYYY-MM-DD `n` days before TODAY (negative: after). */
function ago(n: number): string {
  return new Date(Date.parse(TODAY) - n * DAY_MS).toISOString().slice(0, 10);
}

function push(body: unknown, token: string | null = TOKEN, headers: Record<string, string> = {}) {
  return call(POST, "/api/anki", {
    method: "POST",
    body,
    headers: { ...(token === null ? {} : { Authorization: `Bearer ${token}` }), ...headers },
  });
}

async function heatmap(): Promise<{ res: Response; body: HeatmapResponse }> {
  const res = await call(GET, "/api/anki");
  return { res, body: (await res.json()) as HeatmapResponse };
}

function stored(): AnkiDay[] {
  return db.rows<AnkiDay>("SELECT date, reviews, seconds FROM anki_reviews ORDER BY date");
}

describe("POST /api/anki authentication", () => {
  it("accepts the configured bearer token", async () => {
    const res = await push({ from: ago(1), days: [{ date: ago(0), reviews: 3, seconds: 60 }] });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ stored: 1 });
  });

  it.each([
    ["no Authorization header", null, {}],
    ["a wrong token", "not-the-token", {}],
    ["a token that is a prefix of the real one", TOKEN.slice(0, -1), {}],
    ["a token with extra characters", TOKEN + "x", {}],
    ["the wrong scheme", null, { Authorization: `Basic ${TOKEN}` }],
    ["an empty bearer", null, { Authorization: "Bearer " }],
    ["a token with spaces", null, { Authorization: `Bearer ${TOKEN} extra` }],
  ])("refuses %s with 401", async (_, token, headers) => {
    const res = await push({ from: ago(0), days: [] }, token, headers);
    expect(res.status).toBe(401);
    expect(res.headers.get("WWW-Authenticate")).toBe("Bearer");
    expect(await res.json()).toEqual({ error: "Unauthorized" });
    expect(db.queries).toEqual([]);
  });

  it("refuses every push when ANKI_TOKEN is unset", async () => {
    delete env.ANKI_TOKEN;
    expect((await push({ from: ago(0), days: [] }, "")).status).toBe(401);
    expect((await push({ from: ago(0), days: [] }, "undefined")).status).toBe(401);
  });

  it("checks the token before reading the body", async () => {
    const res = await push("{broken", "wrong");
    expect(res.status).toBe(401);
  });
});

describe("POST /api/anki validation", () => {
  it("refuses a body over 1 MiB by its Content-Length", async () => {
    const res = await push({ from: ago(0), days: [] }, TOKEN, { "Content-Length": String(1024 * 1024 + 1) });
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: "Body too large" });
  });

  it.each<[string, unknown, string]>([
    ["invalid JSON", "{nope", "Invalid JSON"],
    ["a JSON array", [], "`from` must be a YYYY-MM-DD date"],
    ["JSON null", null, "Invalid JSON"],
    ["no from", { days: [] }, "`from` must be a YYYY-MM-DD date"],
    ["a non-date from", { from: "yesterday", days: [] }, "`from` must be a YYYY-MM-DD date"],
    ["an impossible from", { from: "2026-02-30", days: [] }, "`from` must be a YYYY-MM-DD date"],
    ["a from with a time", { from: "2026-06-01T00:00:00Z", days: [] }, "`from` must be a YYYY-MM-DD date"],
    ["days that are not an array", { from: ago(3), days: {} }, `\`days\` must be an array of at most ${MAX_PUSH_DAYS} days`],
    ["a day before from", { from: ago(3), days: [{ date: ago(4), reviews: 1, seconds: 1 }] }, "each day needs a unique YYYY-MM-DD `date` on or after `from`"],
    ["a duplicate day", { from: ago(3), days: [{ date: ago(1), reviews: 1, seconds: 1 }, { date: ago(1), reviews: 2, seconds: 1 }] }, "each day needs a unique YYYY-MM-DD `date` on or after `from`"],
    ["an impossible day", { from: "2026-02-01", days: [{ date: "2026-02-29", reviews: 1, seconds: 1 }] }, "each day needs a unique YYYY-MM-DD `date` on or after `from`"],
    ["a null day", { from: ago(3), days: [null] }, "each day needs a unique YYYY-MM-DD `date` on or after `from`"],
    ["negative reviews", { from: ago(3), days: [{ date: ago(1), reviews: -1, seconds: 0 }] }, "`reviews` and `seconds` must be whole numbers from 0"],
    ["fractional seconds", { from: ago(3), days: [{ date: ago(1), reviews: 1, seconds: 1.5 }] }, "`reviews` and `seconds` must be whole numbers from 0"],
    ["numeric strings", { from: ago(3), days: [{ date: ago(1), reviews: "5", seconds: 10 }] }, "`reviews` and `seconds` must be whole numbers from 0"],
    ["missing seconds", { from: ago(3), days: [{ date: ago(1), reviews: 5 }] }, "`reviews` and `seconds` must be whole numbers from 0"],
  ])("refuses %s with 400 and changes nothing", async (_, body, error) => {
    db.sqlite.exec(`INSERT INTO anki_reviews (date, reviews, seconds) VALUES ('${ago(2)}', 9, 99)`);
    const res = await push(body);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error });
    expect(stored()).toEqual([{ date: ago(2), reviews: 9, seconds: 99 }]);
  });

  it.each<[string, Record<string, unknown>]>([
    ["a percentage over 100", { remembered: 101 }],
    ["a fractional percentage", { remembered: 84.5 }],
    ["new words without a count", { started: { words: [{ word: "爆発", meaning: "explosion" }] } }],
    ["fewer new words than are listed", { started: { count: 0, words: [{ word: "爆発", meaning: "explosion" }] } }],
    ["new words with none listed", { started: { count: 2, words: [] } }],
    ["more words than a day may carry", { missed: Array(MAX_DAY_WORDS + 1).fill({ word: "支給", meaning: "payment", times: 1 }) }],
    ["a blank word", { missed: [{ word: "", meaning: "payment", times: 1 }] }],
    ["a missed word never missed", { missed: [{ word: "支給", meaning: "payment", times: 0 }] }],
  ])("refuses a day with %s", async (_, extra) => {
    const res = await push({ from: ago(1), days: [{ date: ago(0), reviews: 1, seconds: 1, ...extra }] });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/^a day's `remembered` must be/);
    expect(stored()).toEqual([]);
  });

  it("refuses more than MAX_PUSH_DAYS days", async () => {
    const days = Array.from({ length: MAX_PUSH_DAYS + 1 }, (_, i) => ({ date: ago(i), reviews: 1, seconds: 1 }));
    const res = await push({ from: ago(MAX_PUSH_DAYS), days });
    expect(res.status).toBe(400);
  });

  it("accepts exactly MAX_PUSH_DAYS days", async () => {
    const days = Array.from({ length: MAX_PUSH_DAYS }, (_, i) => ({ date: ago(i), reviews: 1, seconds: 1 }));
    const res = await push({ from: ago(MAX_PUSH_DAYS - 1), days });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ stored: MAX_PUSH_DAYS });
  });
});

describe("POST /api/anki storage", () => {
  it("stores the pushed days and drops days with no reviews", async () => {
    const res = await push({
      from: ago(2),
      days: [
        { date: ago(2), reviews: 10, seconds: 600 },
        { date: ago(1), reviews: 0, seconds: 0 },
        { date: ago(0), reviews: 4, seconds: 90 },
      ],
    });
    expect(await res.json()).toEqual({ stored: 2 });
    expect(stored()).toEqual([
      { date: ago(2), reviews: 10, seconds: 600 },
      { date: ago(0), reviews: 4, seconds: 90 },
    ]);
  });

  it("accepts days in any order", async () => {
    await push({
      from: ago(2),
      days: [
        { date: ago(0), reviews: 1, seconds: 1 },
        { date: ago(2), reviews: 2, seconds: 2 },
      ],
    });
    expect(stored().map((d) => d.date)).toEqual([ago(2), ago(0)]);
  });

  it("replaces everything from `from` on and keeps older days", async () => {
    await push({
      from: ago(5),
      days: [
        { date: ago(5), reviews: 5, seconds: 50 },
        { date: ago(3), reviews: 3, seconds: 30 },
        { date: ago(1), reviews: 1, seconds: 10 },
      ],
    });
    // a later push covering the last 3 days: ago(3) changes, ago(1) was deleted in anki.
    await push({ from: ago(3), days: [{ date: ago(3), reviews: 33, seconds: 330 }] });
    expect(stored()).toEqual([
      { date: ago(5), reviews: 5, seconds: 50 },
      { date: ago(3), reviews: 33, seconds: 330 },
    ]);
  });

  it("clears the range with an empty push", async () => {
    await push({ from: ago(2), days: [{ date: ago(1), reviews: 1, seconds: 1 }] });
    await push({ from: ago(2), days: [] });
    expect(stored()).toEqual([]);
  });

  it("is idempotent: the same push twice leaves the same rows", async () => {
    const body = { from: ago(2), days: [{ date: ago(1), reviews: 7, seconds: 70 }] };
    await push(body);
    await push(body);
    expect(stored()).toEqual([{ date: ago(1), reviews: 7, seconds: 70 }]);
  });

  it("rolls back the delete when the insert fails", async () => {
    quietErrors();
    await push({ from: ago(2), days: [{ date: ago(1), reviews: 7, seconds: 70 }] });
    db.failOn(/INSERT INTO anki_reviews/);
    const res = await push({ from: ago(2), days: [{ date: ago(1), reviews: 8, seconds: 80 }] });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Internal error" });
    expect(stored()).toEqual([{ date: ago(1), reviews: 7, seconds: 70 }]);
  });

  it("writes with two statements however many days come in", async () => {
    const days = Array.from({ length: 300 }, (_, i) => ({ date: ago(i), reviews: 1, seconds: 1 }));
    await push({ from: ago(299), days });
    expect(db.queries).toHaveLength(2);
  });
});

describe("GET /api/anki heatmap", () => {
  it("is empty and uncached before the first push", async () => {
    const { res, body } = await heatmap();
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(body).toEqual({ days: [], total: 0 });
  });

  it("covers 365 days, oldest first, ending today", async () => {
    await push({ from: ago(0), days: [{ date: ago(0), reviews: 1, seconds: 60 }] });
    const { res, body } = await heatmap();
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=60");
    expect(body.days).toHaveLength(365);
    expect(body.days[0].date).toBe(ago(364));
    expect(body.days.at(-1)!.date).toBe(TODAY);
    const dates = body.days.map((d) => d.date);
    expect(dates).toEqual([...dates].sort());
    expect(new Set(dates).size).toBe(365);
  });

  it("fills days without reviews with zeros", async () => {
    await push({ from: ago(0), days: [{ date: ago(0), reviews: 1, seconds: 60 }] });
    const { body } = await heatmap();
    expect(body.days[100]).toEqual({ date: body.days[100].date, count: 0, level: 0, minutes: 0 });
  });

  it("shows a push on the very next read", async () => {
    await push({ from: ago(1), days: [{ date: ago(1), reviews: 5, seconds: 300 }] });
    let { body } = await heatmap();
    expect(body.total).toBe(5);

    await push({ from: ago(1), days: [{ date: ago(1), reviews: 5, seconds: 300 }, { date: ago(0), reviews: 7, seconds: 420 }] });
    ({ body } = await heatmap());
    expect(body.total).toBe(12);
    expect(body.days.at(-1)).toMatchObject({ date: TODAY, count: 7, minutes: 7 });
  });

  it("splits busy days into four levels by quartile", async () => {
    // reviews 1..8 on the last 8 days; quartile thresholds are 2, 4 and 6.
    const days = Array.from({ length: 8 }, (_, i) => ({ date: ago(7 - i), reviews: i + 1, seconds: 0 }));
    await push({ from: ago(7), days });
    const { body } = await heatmap();
    expect(body.days.slice(-8).map((d) => [d.count, d.level])).toEqual([
      [1, 1], [2, 1], [3, 2], [4, 2], [5, 3], [6, 3], [7, 4], [8, 4],
    ]);
  });

  it("puts every busy day on level 1 when they are all equal", async () => {
    // all thresholds equal the count, so none is exceeded: level 1.
    await push({ from: ago(2), days: [0, 1, 2].map((n) => ({ date: ago(n), reviews: 5, seconds: 0 })) });
    const { body } = await heatmap();
    expect(new Set(body.days.filter((d) => d.count).map((d) => d.level))).toEqual(new Set([1]));
  });

  it("rounds study time to minutes per day", async () => {
    await push({ from: ago(0), days: [{ date: ago(0), reviews: 1, seconds: 89 }] });
    const { body } = await heatmap();
    expect(body.days.at(-1)!.minutes).toBe(1);
  });

  it("leaves out days older than the window", async () => {
    await push({
      from: ago(400),
      days: [
        { date: ago(400), reviews: 100, seconds: 0 },
        { date: ago(365), reviews: 50, seconds: 0 },
        { date: ago(364), reviews: 2, seconds: 0 },
      ],
    });
    const { body } = await heatmap();
    expect(body.days[0]).toMatchObject({ date: ago(364), count: 2 });
    expect(body.total).toBe(2);
  });

  it("ends on anki's day when it runs ahead of utc", async () => {
    await push({ from: ago(0), days: [{ date: ago(-1), reviews: 3, seconds: 0 }] });
    const { body } = await heatmap();
    expect(body.days.at(-1)).toMatchObject({ date: ago(-1), count: 3 });
    expect(body.days[0].date).toBe(ago(363));
  });

  describe("a day's tooltip", () => {
    async function dayWith(extra: Partial<AnkiDay>) {
      await push({ from: ago(0), days: [{ date: ago(0), reviews: 9, seconds: 60, ...extra }] });
      const { count, level, date, minutes, ...rest } = (await heatmap()).body.days.at(-1)!;
      return rest;
    }

    it("has the percentage and the new words, counting the ones not listed", async () => {
      const words = [{ word: "爆発", meaning: "explosion" }, { word: "拍手", meaning: "clapping hands" }];
      expect(await dayWith({ remembered: 84, started: { count: 24, words } })).toEqual({
        note: "84% remembered",
        about: "New words",
        inline: true,
        items: [
          { title: "爆発", note: "explosion", lang: "ja" },
          { title: "拍手", note: "clapping hands", lang: "ja" },
        ],
        more: 22,
      });
    });

    it("has the words that slipped on a day without new ones", async () => {
      const missed = [
        { word: "支給", meaning: "payment", times: 4 },
        { word: "解決", meaning: "", times: 1 },
      ];
      expect(await dayWith({ remembered: 0, missed })).toEqual({
        note: "0% remembered",
        about: "Words that tripped me up",
        inline: true,
        items: [
          { title: "支給", note: "payment · missed 4 times", lang: "ja" },
          { title: "解決", note: "missed once", lang: "ja" },
        ],
      });
    });

    it("has only the counts from an add-on that sends no more", async () => {
      expect(await dayWith({})).toEqual({});
    });
  });

  describe("highlights", () => {
    it("counts the streak up to today", async () => {
      const days = [0, 1, 2, 4].map((n) => ({ date: ago(n), reviews: 1, seconds: 0 }));
      await push({ from: ago(4), days });
      expect((await heatmap()).body.highlights).toEqual(["Streak: 3 days"]);
    });

    it("keeps the streak when today has no reviews yet", async () => {
      await push({ from: ago(1), days: [{ date: ago(1), reviews: 1, seconds: 0 }] });
      expect((await heatmap()).body.highlights).toEqual(["Streak: 1 day"]);
    });

    it("has no streak after a missed day", async () => {
      await push({ from: ago(2), days: [{ date: ago(2), reviews: 1, seconds: 0 }] });
      expect((await heatmap()).body.highlights).toEqual([]);
    });

    it("adds total hours studied, rounded", async () => {
      await push({
        from: ago(1),
        days: [
          { date: ago(1), reviews: 1, seconds: 3600 * 600 },
          { date: ago(0), reviews: 1, seconds: 3600 * 634 + 1800 },
        ],
      });
      expect((await heatmap()).body.highlights).toEqual(["Streak: 2 days", "1,235 h studied"]);
    });
  });

  it("answers 500 with an empty heatmap when the database fails", async () => {
    quietErrors();
    db.failNext = new Error("D1_ERROR");
    const { res, body } = await heatmap();
    expect(res.status).toBe(500);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(body).toEqual({ days: [], total: 0, error: "Could not load reviews" });
  });
});

it("answers other methods with 405", async () => {
  const res = await call(ALL, "/api/anki", { method: "DELETE" });
  expect(res.status).toBe(405);
  expect(res.headers.get("Allow")).toBe("GET, POST");
});
