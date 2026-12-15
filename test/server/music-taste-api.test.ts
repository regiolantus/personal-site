// GET /api/music-taste (src/pages/api/music-taste.ts): my top artists over the
// last year, for the taste comparison on /music.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MusicTasteResponse } from "../../src/types/music-taste";
import { call, freshEnv, quietErrors } from "../helpers/api";
import type { TestD1Database } from "../helpers/d1";

const NOW = Date.parse("2026-06-15T18:00:00Z");
const today = Math.floor(NOW / 1000 / 86_400);

let db: TestD1Database;

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  db = freshEnv();
});
afterEach(() => vi.useRealTimers());

function seed(rows: { day: number; artist: string; listens: number }[]): void {
  const insert = db.sqlite.prepare(`INSERT INTO listen_artist_days VALUES (?, ?, ?, 0, 0)`);
  for (const r of rows) insert.run(r.day, r.artist, r.listens);
}

async function get(): Promise<{ res: Response; body: MusicTasteResponse }> {
  const { GET } = await import("../../src/pages/api/music-taste");
  const res = await call(GET, "/api/music-taste");
  return { res, body: (await res.json()) as MusicTasteResponse };
}

describe("GET /api/music-taste", () => {
  it("is empty and uncached before any listens are counted", async () => {
    const { res, body } = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(body.artists).toEqual([]);
  });

  it("sends the year's artists, most listened first, days added up", async () => {
    seed([
      { day: today, artist: "Radiohead", listens: 3 },
      { day: today - 1, artist: "Radiohead", listens: 4 },
      { day: today, artist: "Lucy Bedroque", listens: 10 },
      // older than a year: not counted.
      { day: today - 400, artist: "Old Flame", listens: 99 },
    ]);
    const { res, body } = await get();
    expect(body.artists).toEqual([
      { name: "Lucy Bedroque", listens: 10 },
      { name: "Radiohead", listens: 7 },
    ]);
    expect(res.headers.get("Cache-Control")).toMatch(/^public, max-age=\d+$/);
  });

  it("reuses an answer within the isolate", async () => {
    seed([{ day: today, artist: "Radiohead", listens: 3 }]);
    const { GET } = await import("../../src/pages/api/music-taste");
    await call(GET, "/api/music-taste");
    seed([{ day: today, artist: "Lucy Bedroque", listens: 10 }]);
    const body = (await (await call(GET, "/api/music-taste")).json()) as MusicTasteResponse;
    expect(body.artists).toEqual([{ name: "Radiohead", listens: 3 }]);
  });

  it("answers 500 when the database fails and nothing is cached", async () => {
    quietErrors();
    db.sqlite.exec("DROP TABLE listen_artist_days");
    const { res, body } = await get();
    expect(res.status).toBe(500);
    expect(body).toEqual({ artists: [], error: "Could not load listens" });
  });

  it("refuses other methods", async () => {
    const { ALL } = await import("../../src/pages/api/music-taste");
    const res = await call(ALL, "/api/music-taste", { method: "POST" });
    expect(res.status).toBe(405);
  });
});
