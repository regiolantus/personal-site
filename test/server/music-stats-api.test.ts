// GET /api/music-stats (src/pages/api/music-stats.ts): the /music page's numbers,
// built from the D1 tally the listening-hours sync keeps.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MusicStatsResponse } from "../../src/types/music-stats";
import { call, freshEnv, quietErrors } from "../helpers/api";
import { settleWaitUntil } from "../helpers/cloudflare-workers";
import type { TestD1Database } from "../helpers/d1";
import { json, mockFetch, type FetchMock } from "../helpers/fetch";

const API = "https://api.listenbrainz.org/1/user/regiolantus";
// 14:00 in New York, a monday.
const NOW = Date.parse("2026-06-15T18:00:00Z");
const HOUR_S = 3600;
const DAY_S = 86_400;
const nowS = NOW / 1000;
const at = (iso: string) => Date.parse(iso) / 1000;

let db: TestD1Database;
let net: FetchMock;

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  db = freshEnv();
  net = mockFetch();
  // the background sync; the seeded state is fresh, so it rarely runs.
  net.on(`${API}/listens`, json({ payload: { listens: [] } }));
  net.on(`${API}/listen-count`, json({ payload: { count: 0 } }));
});
afterEach(() => vi.useRealTimers());

interface Seed {
  listens: number[];
  artists?: { day: number; artist: string; listens: number; ms?: number; timed?: number }[];
  oldest?: number;
  done?: boolean;
  firstListen?: number | null;
  allTime?: number | null;
}

/** seeds the tally and marks the sync as just run, so GET triggers no fetch. */
function seed({ listens, artists = [], oldest = Math.min(...listens), done = true, firstListen = null, allTime = null }: Seed) {
  const insert = db.sqlite.prepare(
    `INSERT INTO listen_hours (hour, listens) VALUES (?, 1) ON CONFLICT (hour) DO UPDATE SET listens = listens + 1`
  );
  for (const t of listens) insert.run(Math.floor(t / HOUR_S));
  const artist = db.sqlite.prepare(`INSERT INTO listen_artist_days VALUES (?, ?, ?, ?, ?)`);
  for (const a of artists) artist.run(a.day, a.artist, a.listens, a.ms ?? 0, a.timed ?? 0);
  db.sqlite
    .prepare(`UPDATE listen_sync SET newest = ?, oldest = ?, done = ?, synced_at = ?, first_listen = ?, all_time = ?`)
    .run(Math.max(...listens), oldest, done ? 1 : 0, NOW, firstListen, allTime);
}

async function get(): Promise<{ res: Response; body: MusicStatsResponse }> {
  const { GET } = await import("../../src/pages/api/music-stats");
  const res = await call(GET, "/api/music-stats");
  await settleWaitUntil();
  return { res, body: (await res.json()) as MusicStatsResponse };
}

/** noon in New York on a YYYY-MM-DD, `n` times a few seconds apart. */
function onDay(date: string, n = 1): number[] {
  return Array.from({ length: n }, (_, i) => at(`${date}T16:00:00Z`) + i);
}

const today = Math.floor(nowS / DAY_S);

describe("GET /api/music-stats", () => {
  it("is empty and uncached before any listens are counted", async () => {
    const { res, body } = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(body).toMatchObject({ since: null, total: 0, months: [], topArtists: [], artistPeriods: [], allTime: null });
  });

  it("starts a background sync when visited", async () => {
    await get();
    expect(net.calls(`${API}/listens`)).toHaveLength(1);
  });

  it("counts listens, days and the daily average since the first day counted", async () => {
    // jun 10 to jun 15 is six days, today included.
    seed({ listens: [...onDay("2026-06-10", 4), ...onDay("2026-06-12", 2), ...onDay("2026-06-15", 3)], done: false });
    const { body } = await get();
    expect(body).toMatchObject({ since: "2026-06-10", fullYear: false, total: 9, days: 6, activeDays: 3, dailyAverage: 1.5 });
  });

  it("puts late-night listens on their New York day", async () => {
    // 03:30 utc on jun 14 is 23:30 on jun 13 in New York.
    seed({ listens: [at("2026-06-14T03:30:00Z"), ...onDay("2026-06-13")], done: false });
    const { body } = await get();
    expect(body.busiestDay).toEqual({ date: "2026-06-13", listens: 2 });
    expect(body.activeDays).toBe(1);
  });

  it("finds the longest streak and the busiest day", async () => {
    seed({
      listens: [
        ...onDay("2026-06-01"),
        ...onDay("2026-06-02", 5),
        ...onDay("2026-06-03"),
        ...onDay("2026-06-05"),
        ...onDay("2026-06-06"),
      ],
      done: false,
    });
    const { body } = await get();
    expect(body.longestStreak).toEqual({ days: 3, start: "2026-06-01", end: "2026-06-03" });
    expect(body.busiestDay).toEqual({ date: "2026-06-02", listens: 5 });
  });

  it("keeps a current streak through yesterday while today has no listens yet", async () => {
    seed({ listens: [...onDay("2026-06-12"), ...onDay("2026-06-13"), ...onDay("2026-06-14")], done: false });
    expect((await get()).body.currentStreak).toBe(3);
  });

  it("counts today in the current streak", async () => {
    seed({ listens: [...onDay("2026-06-14"), at("2026-06-15T15:00:00Z")], done: false });
    expect((await get()).body.currentStreak).toBe(2);
  });

  it("has no current streak after a day off", async () => {
    seed({ listens: [...onDay("2026-06-12"), ...onDay("2026-06-13")], done: false });
    expect((await get()).body.currentStreak).toBe(0);
  });

  it("gives twelve months up to this one for a full year", async () => {
    seed({
      listens: [...onDay("2025-07-04", 2), ...onDay("2026-01-20", 3), ...onDay("2026-06-15")],
      oldest: nowS - 366 * DAY_S,
    });
    const { body } = await get();
    expect(body.fullYear).toBe(true);
    expect(body.months.map((m) => m.month)).toEqual([
      "2025-07", "2025-08", "2025-09", "2025-10", "2025-11", "2025-12",
      "2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06",
    ]);
    expect(body.months[0].listens).toBe(2);
    expect(body.months[6].listens).toBe(3);
    expect(body.months[11].listens).toBe(1);
  });

  it("starts the months at the first counted month while the year fills in", async () => {
    seed({ listens: [...onDay("2026-04-20"), ...onDay("2026-06-01")], done: false });
    const { body } = await get();
    expect(body.months).toEqual([
      { month: "2026-04", listens: 1 },
      { month: "2026-05", listens: 0 },
      { month: "2026-06", listens: 1 },
    ]);
  });

  it("lists the top artists over the last 365 days, most first", async () => {
    seed({
      listens: onDay("2026-06-10"),
      artists: [
        { day: today, artist: "B", listens: 3 },
        { day: today - 10, artist: "A", listens: 2 },
        { day: today - 20, artist: "A", listens: 4 },
        { day: today - 400, artist: "C", listens: 50 },
        { day: today, artist: "D", listens: 3 },
      ],
      done: false,
    });
    const { body } = await get();
    expect(body.topArtists).toEqual([
      { name: "A", listens: 6 },
      { name: "B", listens: 3 },
      { name: "D", listens: 3 },
    ]);
    expect(body.artists).toBe(3);
  });

  it("lists the top artists over shorter windows, shorter than the days counted", async () => {
    seed({
      listens: [...onDay("2025-12-01"), ...onDay("2026-06-10")],
      artists: [
        { day: today, artist: "B", listens: 3 },
        { day: today - 7, artist: "A", listens: 2 },
        { day: today - 8, artist: "A", listens: 5 },
        { day: today - 100, artist: "C", listens: 9 },
      ],
      done: false,
    });
    const { body } = await get();
    // dec 1 to jun 15 is 197 days: every window but the year's.
    expect(body.artistPeriods).toEqual([
      { days: 7, artists: 2, top: [{ name: "B", listens: 3 }, { name: "A", listens: 2 }] },
      { days: 30, artists: 2, top: [{ name: "A", listens: 7 }, { name: "B", listens: 3 }] },
      { days: 90, artists: 2, top: [{ name: "A", listens: 7 }, { name: "B", listens: 3 }] },
      { days: 180, artists: 3, top: [{ name: "C", listens: 9 }, { name: "A", listens: 7 }, { name: "B", listens: 3 }] },
    ]);
  });

  it("leaves out windows as long as the days counted", async () => {
    seed({ listens: onDay("2026-06-10"), artists: [{ day: today, artist: "B", listens: 3 }], done: false });
    const { body } = await get();
    // jun 10 to jun 15 is six days counted: even the 7-day window would only repeat them.
    expect(body.artistPeriods).toEqual([]);
  });

  it("keeps ten artists", async () => {
    seed({
      listens: onDay("2026-06-10"),
      artists: Array.from({ length: 14 }, (_, i) => ({ day: today, artist: `artist ${i}`, listens: i + 1 })),
      done: false,
    });
    const { body } = await get();
    expect(body.topArtists).toHaveLength(10);
    expect(body.topArtists[0]).toEqual({ name: "artist 13", listens: 14 });
    expect(body.artists).toBe(14);
  });

  it("estimates hours from the average known track length", async () => {
    // 3 known lengths averaging 4 minutes; 60 listens in all: 4 hours.
    seed({
      listens: onDay("2026-06-10", 60),
      artists: [{ day: today - 5, artist: "A", listens: 60, ms: 3 * 240_000, timed: 3 }],
      done: false,
    });
    expect((await get()).body.hours).toBe(4);
  });

  it("has no hours when no track length is known", async () => {
    seed({ listens: onDay("2026-06-10"), artists: [{ day: today - 5, artist: "A", listens: 1 }], done: false });
    expect((await get()).body.hours).toBeNull();
  });

  it("gives the all-time count with the day of the first listen", async () => {
    seed({ listens: onDay("2026-06-10"), firstListen: 1_544_838_152, allTime: 222_448, done: false });
    expect((await get()).body.allTime).toEqual({ listens: 222_448, since: "2018-12-14" });
  });

  it("has no all-time numbers until a sync learns both", async () => {
    seed({ listens: onDay("2026-06-10"), allTime: 222_448, done: false });
    expect((await get()).body.allTime).toBeNull();
  });

  it("caches a full year for 5 minutes and a filling one for 1", async () => {
    seed({ listens: onDay("2026-06-10"), oldest: nowS - 366 * DAY_S });
    expect((await get()).res.headers.get("Cache-Control")).toBe("public, max-age=300");
    vi.resetModules();
    db = freshEnv();
    seed({ listens: onDay("2026-06-10"), done: false });
    expect((await get()).res.headers.get("Cache-Control")).toBe("public, max-age=60");
  });

  it("reuses an answer per isolate until its ttl passes", async () => {
    seed({ listens: onDay("2026-06-10"), oldest: nowS - 366 * DAY_S });
    const { GET } = await import("../../src/pages/api/music-stats");
    await call(GET, "/api/music-stats");
    const reads = db.queries.length;
    vi.setSystemTime(NOW + 4 * 60_000);
    await call(GET, "/api/music-stats");
    expect(db.queries.length).toBe(reads);
  });

  it("answers 500 when the database fails", async () => {
    quietErrors();
    db.failOn(/FROM listen_artist_days/);
    const { res, body } = await get();
    expect(res.status).toBe(500);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(body).toMatchObject({ since: null, error: "Could not load listens" });
  });

  it("serves the cached answer, uncached, when the database fails later", async () => {
    quietErrors();
    seed({ listens: onDay("2026-06-10"), done: false });
    const { GET } = await import("../../src/pages/api/music-stats");
    await call(GET, "/api/music-stats");
    vi.setSystemTime(NOW + 2 * 60_000);
    db.failOn(/FROM listen_artist_days/);
    const res = await call(GET, "/api/music-stats");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(((await res.json()) as MusicStatsResponse).total).toBe(1);
  });

  it("answers other methods with 405", async () => {
    const { ALL } = await import("../../src/pages/api/music-stats");
    const res = await call(ALL, "/api/music-stats", { method: "POST" });
    expect(res.status).toBe(405);
    expect(res.headers.get("Allow")).toBe("GET");
  });
});
