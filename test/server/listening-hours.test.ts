// the listening punchcard: the D1 tally synced from listenbrainz in the
// background (src/server/listening-hours.ts) and the /api/listening-hours route
// that turns it into a weekday × hour grid in New York time.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PunchcardResponse } from "../../src/types/punchcard";
import { call, freshEnv, quietErrors } from "../helpers/api";
import { settleWaitUntil } from "../helpers/cloudflare-workers";
import type { TestD1Database } from "../helpers/d1";
import { json, mockFetch, type FetchMock } from "../helpers/fetch";

const LISTENS = "https://api.listenbrainz.org/1/user/regiolantus/listens";
const COUNT = "https://api.listenbrainz.org/1/user/regiolantus/listen-count";
const NOW = Date.parse("2026-06-15T18:00:00Z");
const HOUR_S = 3600;
const DAY_S = 86_400;
const WINDOW_S = 365 * DAY_S;
const nowS = NOW / 1000;

let db: TestD1Database;
let net: FetchMock;

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  db = freshEnv();
  net = mockFetch();
});
afterEach(() => vi.useRealTimers());

interface FakeListen {
  at: number;
  artist?: string;
  ms?: number;
}

/**
 * a fake listenbrainz /listens over `listens`, honouring count, min_ts and max_ts
 * like the real api: newest first; with min_ts, the oldest `count` after it.
 * /listen-count answers with how many there are. returns the times, newest first.
 */
function serveListens(listens: (number | FakeListen)[], { firstListen = 1_500_000_000 } = {}) {
  const all = listens.map((l) => (typeof l === "number" ? { at: l } : l)).sort((a, b) => b.at - a.at);
  net.on(LISTENS, (req) => {
    const q = new URL(req.url).searchParams;
    const count = Number(q.get("count"));
    let page: FakeListen[];
    if (q.has("min_ts")) page = all.filter((l) => l.at > Number(q.get("min_ts"))).slice(-count);
    else if (q.has("max_ts")) page = all.filter((l) => l.at < Number(q.get("max_ts"))).slice(0, count);
    else page = all.slice(0, count);
    return json({
      payload: {
        count: page.length,
        oldest_listen_ts: all.length ? firstListen : undefined,
        listens: page.map((l) => ({
          listened_at: l.at,
          track_metadata: {
            artist_name: l.artist ?? "a",
            track_name: "t",
            ...(l.ms ? { additional_info: { duration_ms: l.ms } } : {}),
          },
        })),
      },
    });
  });
  net.on(COUNT, json({ payload: { count: all.length } }));
  return all.map((l) => l.at);
}

/** the calls to /listens so far. */
const listenCalls = () => net.calls(LISTENS);

/** runs one background sync the way a visit triggers it. */
async function syncOnce() {
  const { syncInBackground } = await import("../../src/server/listening-hours");
  syncInBackground();
  await settleWaitUntil();
}

function tally(): Map<number, number> {
  return new Map(db.rows<{ hour: number; listens: number }>("SELECT hour, listens FROM listen_hours").map((r) => [r.hour, r.listens]));
}

function syncState() {
  return db.rows<{
    newest: number | null;
    oldest: number | null;
    done: number;
    synced_at: number;
    first_listen: number | null;
    all_time: number | null;
  }>("SELECT newest, oldest, done, synced_at, first_listen, all_time FROM listen_sync")[0];
}

/** the artist tally as "day artist" -> [listens, ms, timed]. */
function artistTally(): Map<string, [number, number, number]> {
  return new Map(
    db
      .rows<{ day: number; artist: string; listens: number; ms: number; timed: number }>("SELECT * FROM listen_artist_days")
      .map((r) => [`${r.day} ${r.artist}`, [r.listens, r.ms, r.timed]])
  );
}

function expectedTally(times: number[]): Map<number, number> {
  const m = new Map<number, number>();
  for (const t of times) m.set(Math.floor(t / HOUR_S), (m.get(Math.floor(t / HOUR_S)) ?? 0) + 1);
  return m;
}

/** `n` distinct listen times spread back from now across `days` days. */
function spread(n: number, days: number): number[] {
  return Array.from({ length: n }, (_, i) => Math.floor(nowS - 60 - (i * days * DAY_S) / n));
}

describe("readTally", () => {
  it("is empty before the first sync", async () => {
    const { readTally } = await import("../../src/server/listening-hours");
    expect(await readTally()).toEqual({ hours: [], oldest: null, done: false, firstListen: null, allTime: null });
  });

  it("returns hours inside the window with the sync state", async () => {
    const hourNow = Math.floor(nowS / HOUR_S);
    db.sqlite.exec(`INSERT INTO listen_hours VALUES (${hourNow}, 3), (${hourNow - 365 * 24 - 5}, 9)`);
    db.sqlite.exec(`UPDATE listen_sync SET newest = ${nowS}, oldest = 100, done = 1, first_listen = 50, all_time = 9000`);
    const { readTally } = await import("../../src/server/listening-hours");
    expect(await readTally()).toEqual({ hours: [[hourNow, 3]], oldest: 100, done: true, firstListen: 50, allTime: 9000 });
  });
});

describe("background sync", () => {
  it("fills the tally from the latest page on the first sync", async () => {
    const times = serveListens(spread(100, 10));
    await syncOnce();
    expect(tally()).toEqual(expectedTally(times));
    expect(syncState()).toMatchObject({ newest: times[0], oldest: times.at(-1), done: 1, synced_at: NOW });
    expect(new URL(listenCalls()[0].url).searchParams.get("count")).toBe("250");
  });

  it("stores nothing for an account with no listens", async () => {
    serveListens([]);
    await syncOnce();
    expect(tally().size).toBe(0);
    expect(syncState()).toMatchObject({ newest: null, oldest: null, done: 0 });
  });

  it("makes at most 4 api calls per sync", async () => {
    serveListens(spread(5000, 300));
    await syncOnce();
    expect(listenCalls()).toHaveLength(4);
  });

  it("waits a minute between syncs while backfilling", async () => {
    serveListens(spread(5000, 300));
    await syncOnce();
    vi.setSystemTime(NOW + 59_000);
    await syncOnce();
    expect(listenCalls()).toHaveLength(4);
    vi.setSystemTime(NOW + 61_000);
    await syncOnce();
    expect(listenCalls()).toHaveLength(8);
  });

  it("waits 15 minutes between syncs once the year is counted", async () => {
    serveListens(spread(10, 1));
    await syncOnce();
    expect(syncState().done).toBe(1);
    vi.setSystemTime(NOW + 14 * 60_000);
    await syncOnce();
    expect(listenCalls()).toHaveLength(1);
    vi.setSystemTime(NOW + 16 * 60_000);
    await syncOnce();
    expect(listenCalls()).toHaveLength(2);
  });

  it("counts every listen exactly once across many syncs, new listens included", async () => {
    // 2,000 listens over 300 days: 8 pages, so several syncs page back through them.
    let times = spread(2000, 300);
    serveListens(times);
    let clock = NOW;
    for (let i = 0; i < 10 && syncState().done !== 1; i++) {
      await syncOnce();
      clock += 61_000;
      vi.setSystemTime(clock);
    }
    expect(syncState().done).toBe(1);
    expect(tally()).toEqual(expectedTally(times));

    // 600 new listens arrive (more than two pages); the next sync catches up on all.
    const fresh = Array.from({ length: 600 }, (_, i) => Math.floor(clock / 1000) + 3600 + i * 7);
    clock += 3 * 60 * 60_000;
    vi.setSystemTime(clock);
    times = [...times, ...fresh];
    serveListens(times);
    await syncOnce();
    expect(tally()).toEqual(expectedTally(times));
    expect(syncState().newest).toBe(Math.max(...fresh));
  });

  it("catches up on new listens before backfilling", async () => {
    serveListens(spread(5000, 300));
    await syncOnce();
    vi.setSystemTime(NOW + 61_000);
    const before = listenCalls().length;
    await syncOnce();
    const params = listenCalls()
      .slice(before)
      .map((r) => new URL(r.url).searchParams);
    expect(params[0].has("min_ts")).toBe(true);
    expect(params.slice(1).every((p) => p.has("max_ts"))).toBe(true);
  });

  it("stops backfilling at the window's start", async () => {
    // a listen every 6 hours for two years: 2,920 listens, the older half outside the window.
    const times = Array.from({ length: 2920 }, (_, i) => nowS - 60 - i * 6 * HOUR_S);
    serveListens(times);
    let clock = NOW;
    for (let i = 0; i < 20 && syncState().done !== 1; i++) {
      await syncOnce();
      clock += 61_000;
      vi.setSystemTime(clock);
    }
    expect(syncState().done).toBe(1);
    expect(syncState().oldest).toBeLessThanOrEqual(nowS - WINDOW_S);
    // it stopped within one page of the window's start rather than reading back two years.
    expect(listenCalls().length).toBeLessThanOrEqual(Math.ceil(1460 / 250) + 2);
  });

  it("adds to hours already counted", async () => {
    const hour = Math.floor((nowS - 3600) / HOUR_S);
    serveListens([hour * HOUR_S + 10]);
    await syncOnce();
    vi.setSystemTime(NOW + 16 * 60_000);
    serveListens([hour * HOUR_S + 10, hour * HOUR_S + 20, hour * HOUR_S + 30]);
    await syncOnce();
    expect(tally().get(hour)).toBe(3);
  });

  it("prunes hours more than a day older than the window", async () => {
    const hourNow = Math.floor(nowS / HOUR_S);
    const stale = hourNow - 365 * 24 - 25;
    const edge = hourNow - 365 * 24 - 23;
    db.sqlite.exec(`INSERT INTO listen_hours VALUES (${stale}, 1), (${edge}, 1)`);
    serveListens([nowS - 100]);
    await syncOnce();
    expect(tally().has(stale)).toBe(false);
    expect(tally().has(edge)).toBe(true);
  });

  it("runs one sync at a time per isolate", async () => {
    serveListens(spread(10, 1));
    const { syncInBackground } = await import("../../src/server/listening-hours");
    syncInBackground();
    syncInBackground();
    syncInBackground();
    await settleWaitUntil();
    expect(listenCalls()).toHaveLength(1);
  });

  it("lets only one of two isolates claim a due sync", async () => {
    serveListens(spread(10, 1));
    const a = await import("../../src/server/listening-hours");
    vi.resetModules();
    const b = await import("../../src/server/listening-hours");
    expect(a).not.toBe(b);
    a.syncInBackground();
    b.syncInBackground();
    await settleWaitUntil();
    expect(listenCalls()).toHaveLength(1);
  });

  it("logs a failed sync and keeps what was stored", async () => {
    const errors = quietErrors();
    serveListens(spread(5000, 300));
    await syncOnce();
    const before = tally();
    vi.setSystemTime(NOW + 61_000);
    net.on(LISTENS, json({}, 503));
    await syncOnce();
    expect(errors).toHaveBeenCalled();
    expect(tally()).toEqual(before);
  });

  it("does not move the cursors when storing a page fails", async () => {
    quietErrors();
    serveListens(spread(10, 1));
    db.failOn(/INSERT INTO listen_hours/);
    await syncOnce();
    expect(syncState()).toMatchObject({ newest: null, oldest: null, done: 0 });
  });
});

describe("artist tally", () => {
  it("counts listens and known track lengths per utc day and artist", async () => {
    const today = Math.floor(nowS / DAY_S);
    serveListens([
      { at: today * DAY_S + 100, artist: "A", ms: 200_000 },
      { at: today * DAY_S + 200, artist: "A", ms: 100_000 },
      { at: today * DAY_S + 300, artist: "A" },
      { at: today * DAY_S + 400, artist: "B", ms: 60_000 },
      { at: (today - 1) * DAY_S + 100, artist: "A", ms: 1_000 },
    ]);
    await syncOnce();
    expect(artistTally()).toEqual(
      new Map([
        [`${today} A`, [3, 300_000, 2]],
        [`${today} B`, [1, 60_000, 1]],
        [`${today - 1} A`, [1, 1_000, 1]],
      ])
    );
  });

  it("adds to an artist's day across syncs", async () => {
    const at = nowS - 3600;
    serveListens([{ at, artist: "A", ms: 1000 }]);
    await syncOnce();
    vi.setSystemTime(NOW + 16 * 60_000);
    serveListens([
      { at, artist: "A", ms: 1000 },
      { at: at + 10, artist: "A", ms: 2000 },
    ]);
    await syncOnce();
    expect(artistTally().get(`${Math.floor(at / DAY_S)} A`)).toEqual([2, 3000, 2]);
  });

  it("matches the hour tally once the year is counted", async () => {
    const times = spread(2000, 300);
    serveListens(times.map((at, i) => ({ at, artist: `artist ${i % 7}` })));
    let clock = NOW;
    for (let i = 0; i < 10 && syncState().done !== 1; i++) {
      await syncOnce();
      clock += 61_000;
      vi.setSystemTime(clock);
    }
    const listens = [...artistTally().values()].reduce((n, [l]) => n + l, 0);
    expect(listens).toBe(2000);
  });

  it("prunes days more than a day older than the window", async () => {
    const today = Math.floor(nowS / DAY_S);
    db.sqlite.exec(
      `INSERT INTO listen_artist_days VALUES (${today - 367}, 'old', 1, 0, 0), (${today - 366}, 'edge', 1, 0, 0)`
    );
    serveListens([nowS - 100]);
    await syncOnce();
    expect(artistTally().has(`${today - 367} old`)).toBe(false);
    expect(artistTally().has(`${today - 366} edge`)).toBe(true);
  });

  it("does not count a page's artists when storing it fails", async () => {
    quietErrors();
    serveListens(spread(10, 1));
    db.failOn(/INSERT INTO listen_artist_days/);
    await syncOnce();
    expect(tally().size).toBe(0);
    expect(syncState()).toMatchObject({ newest: null, oldest: null, done: 0 });
  });
});

describe("all-time numbers", () => {
  it("stores the first listen ever and the listen count", async () => {
    serveListens(spread(10, 1), { firstListen: 1_544_838_152 });
    await syncOnce();
    expect(syncState()).toMatchObject({ first_listen: 1_544_838_152, all_time: 10 });
    expect(net.calls(COUNT)).toHaveLength(1);
  });

  it("asks for the count once per sync, even with nothing new", async () => {
    serveListens(spread(10, 1));
    await syncOnce();
    vi.setSystemTime(NOW + 16 * 60_000);
    await syncOnce();
    expect(net.calls(COUNT)).toHaveLength(2);
  });

  it("logs a failed count and keeps the year's tally", async () => {
    const errors = quietErrors();
    const times = serveListens(spread(10, 1));
    net.on(COUNT, json({}, 503));
    await syncOnce();
    expect(errors).toHaveBeenCalled();
    expect(tally()).toEqual(expectedTally(times));
    expect(syncState().all_time).toBeNull();
  });
});

describe("GET /api/listening-hours", () => {
  /** seeds the tally directly and marks the sync as just run, so GET triggers no fetch. */
  function seed(listens: number[], { oldest = Math.min(...listens), done = true } = {}) {
    const insert = db.sqlite.prepare(
      `INSERT INTO listen_hours (hour, listens) VALUES (?, 1) ON CONFLICT (hour) DO UPDATE SET listens = listens + 1`
    );
    for (const t of listens) insert.run(Math.floor(t / HOUR_S));
    db.sqlite
      .prepare(`UPDATE listen_sync SET newest = ?, oldest = ?, done = ?, synced_at = ?`)
      .run(Math.max(...listens), oldest, done ? 1 : 0, NOW);
  }

  async function get(): Promise<{ res: Response; body: PunchcardResponse }> {
    const { GET } = await import("../../src/pages/api/listening-hours");
    const res = await call(GET, "/api/listening-hours");
    await settleWaitUntil();
    return { res, body: (await res.json()) as PunchcardResponse };
  }

  const at = (iso: string) => Date.parse(iso) / 1000;

  it("is empty and uncached before any listens are counted", async () => {
    serveListens([]);
    const { res, body } = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(body).toMatchObject({ total: 0, since: null, fullYear: false, timeZone: "America/New_York" });
    expect(body.counts).toHaveLength(7);
    expect(body.counts.every((row) => row.length === 24 && row.every((c) => c === 0))).toBe(true);
  });

  it("starts a background sync when visited", async () => {
    serveListens(spread(10, 1));
    await get();
    expect(listenCalls()).toHaveLength(1);
    expect(tally().size).toBeGreaterThan(0);
  });

  it("places listens by New York weekday and hour, across daylight saving", async () => {
    seed([
      at("2026-06-15T16:30:00Z"), // mon 12:30 EDT
      at("2026-01-05T17:30:00Z"), // mon 12:30 EST
      at("2026-06-14T03:30:00Z"), // sun 03:30 utc = sat 23:30 EDT
      at("2026-03-08T06:30:00Z"), // sun 01:30 EST, before the switch
      at("2026-03-08T07:30:00Z"), // sun 03:30 EDT, after it
      at("2025-11-02T05:30:00Z"), // sun 01:30 EDT, first pass
      at("2025-11-02T06:30:00Z"), // sun 01:30 EST, second pass
    ]);
    const { body } = await get();
    expect(body.total).toBe(7);
    expect(body.counts[0][12]).toBe(2);
    expect(body.counts[5][23]).toBe(1);
    expect(body.counts[6][1]).toBe(3);
    expect(body.counts[6][3]).toBe(1);
    expect(body.counts.flat().reduce((a, b) => a + b, 0)).toBe(7);
  });

  it("shades cells into levels by quartile", async () => {
    // monday hours 0..7 with 1..8 listens each.
    const listens: number[] = [];
    for (let h = 0; h < 8; h++) {
      for (let n = 0; n <= h; n++) listens.push(at(`2026-06-08T${String(h + 4).padStart(2, "0")}:00:00Z`) + n);
    }
    seed(listens);
    const { body } = await get();
    expect(body.counts[0].slice(0, 8)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(body.levels[0].slice(0, 8)).toEqual([1, 1, 2, 2, 3, 3, 4, 4]);
    expect(body.levels[0][8]).toBe(0);
  });

  it("reports a full year once counting reached the window's start", async () => {
    seed([nowS - 3600], { oldest: nowS - WINDOW_S - 10 });
    const { res, body } = await get();
    expect(body.fullYear).toBe(true);
    expect(body.since).toBe("2025-06-15");
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=300");
  });

  it("says since when, and caches briefly, while the year is still filling", async () => {
    seed([at("2026-05-01T16:00:00Z")], { done: false });
    const { res, body } = await get();
    expect(body.fullYear).toBe(false);
    expect(body.since).toBe("2026-05-01");
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=60");
  });

  it("is not a full year for an account younger than a year", async () => {
    seed([at("2026-05-01T16:00:00Z")], { done: true });
    expect((await get()).body.fullYear).toBe(false);
  });

  it("reuses an answer per isolate until its ttl passes", async () => {
    seed([nowS - 3600], { oldest: nowS - WINDOW_S - 10 });
    const { GET } = await import("../../src/pages/api/listening-hours");
    await call(GET, "/api/listening-hours");
    const reads = db.queries.length;
    vi.setSystemTime(NOW + 4 * 60_000);
    await call(GET, "/api/listening-hours");
    expect(db.queries.length).toBe(reads);
    vi.setSystemTime(NOW + 6 * 60_000);
    serveListens([]);
    await call(GET, "/api/listening-hours");
    await settleWaitUntil();
    expect(db.queries.length).toBeGreaterThan(reads);
  });

  it("answers 500 with an empty grid when the database fails", async () => {
    quietErrors();
    db.failOn(/SELECT hour, listens FROM listen_hours/);
    const { res, body } = await get();
    expect(res.status).toBe(500);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(body).toMatchObject({ total: 0, since: null, error: "Could not load listens" });
  });

  it("serves the cached answer, uncached, when the database fails later", async () => {
    quietErrors();
    seed([nowS - 3600], { done: false });
    const { GET } = await import("../../src/pages/api/listening-hours");
    await call(GET, "/api/listening-hours");
    vi.setSystemTime(NOW + 2 * 60_000);
    db.failOn(/SELECT hour, listens FROM listen_hours/);
    const res = await call(GET, "/api/listening-hours");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(((await res.json()) as PunchcardResponse).total).toBe(1);
  });

  it("answers other methods with 405", async () => {
    const { ALL } = await import("../../src/pages/api/listening-hours");
    const res = await call(ALL, "/api/listening-hours", { method: "POST" });
    expect(res.status).toBe(405);
    expect(res.headers.get("Allow")).toBe("GET");
  });
});
