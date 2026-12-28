// contract tests against the real third-party services the site depends on.
// they check that each api still answers in the shape our clients parse, which
// the mocked unit tests cannot. opt-in, since they need the network:
//   npm run test:live
// set LIVE_DISCORD_WEBHOOK_URL to also post a test message to a discord webhook.
import { describe, expect, it } from "vitest";
import { POST as postComment } from "../../src/pages/api/comments";
import { fetchListUpdates } from "../../src/server/anilist";
import { findTrack, getTrack } from "../../src/server/deezer";
import { fetchCommits } from "../../src/scripts/github-commits";
import { fetchContributions } from "../../src/server/github";
import { fetchLatestListen, fetchListenCount, fetchListens } from "../../src/server/listenbrainz";
import { fakeAi } from "../helpers/ai";
import { call, freshEnv } from "../helpers/api";
import { env, settleWaitUntil } from "../helpers/cloudflare-workers";

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

describe("deezer", () => {
  it("finds a well-known song with a preview", async () => {
    const match = await findTrack("Daft Punk", "Harder, Better, Faster, Stronger");
    expect(match).not.toBeNull();
    expect(match!.id).toBeGreaterThan(0);
    expect(match!.link).toMatch(/^https:\/\/www\.deezer\.com\//);
    expect(match!.cover).toMatch(/^https:\/\//);
  });

  it("returns a playable preview url for a track id", async () => {
    const match = await findTrack("Daft Punk", "One More Time");
    expect(match).not.toBeNull();
    const track = await getTrack(match!.id);
    expect(track?.preview).toMatch(/^https:\/\/.+\.mp3/);
    const clip = await fetch(track!.preview, { method: "HEAD" });
    expect(clip.ok).toBe(true);
    expect(clip.headers.get("Content-Type")).toMatch(/audio/);
  });

  it("still reports unknown tracks with error code 800", async () => {
    expect(await getTrack(1)).toBeNull();
  });

  it("returns null rather than a wrong song", async () => {
    expect(await findTrack("Definitely Not A Real Artist 9f3k2", "Nor A Real Song x7q")).toBeNull();
  });
});

describe("listenbrainz", () => {
  it("answers the latest listen in the shape we parse", async () => {
    const listen = await fetchLatestListen();
    if (listen === null) return; // an account with no listens is a valid answer.
    expect(typeof listen.name).toBe("string");
    expect(typeof listen.artist).toBe("string");
    expect(typeof listen.album).toBe("string");
    expect(typeof listen.nowPlaying).toBe("boolean");
    if (!listen.nowPlaying) expect(Date.parse(listen.playedAt!)).not.toBeNaN();
    if (listen.url) expect(listen.url).toMatch(/^https?:\/\//);
    if (listen.coverArt) expect(listen.coverArt).toMatch(/^https:\/\/(coverartarchive\.org\/release|archive\.org\/download)\//);
  });

  it("links a cover that loads", async () => {
    const listen = await fetchLatestListen();
    if (!listen?.coverArt) return; // not every listen is mapped to a release with art.
    const cover = await fetch(listen.coverArt, { method: "HEAD" });
    expect(cover.ok).toBe(true);
    expect(cover.headers.get("Content-Type")).toMatch(/^image\//);
  });

  it("pages listens newest first, honouring max_ts and min_ts", async () => {
    const times = async (range: { minTs?: number; maxTs?: number }, count: number) =>
      (await fetchListens(range, count)).listens.map((l) => l.at);
    const latest = await times({}, 25);
    expect(latest.every((t) => Number.isInteger(t) && t > 1_000_000_000)).toBe(true);
    expect(latest).toEqual([...latest].sort((a, b) => b - a));
    if (latest.length < 3) return;

    const older = await times({ maxTs: latest[1] }, 5);
    expect(older.every((t) => t < latest[1])).toBe(true);

    const newer = await times({ minTs: latest.at(-1)! }, 5);
    expect(newer.every((t) => t > latest.at(-1)!)).toBe(true);
  });

  it("names an artist on every listen, a believable length on some, and the first listen", async () => {
    const page = await fetchListens({}, 250);
    expect(page.firstListen).toBeGreaterThan(1_000_000_000);
    expect(page.listens.every((l) => l.artist.length > 0)).toBe(true);
    // listens imported from last.fm carry no length, so only some have one; none
    // at all would mean the api changed the field we read.
    if (page.listens.length >= 10) {
      expect(page.listens.filter((l) => l.ms !== null).length).toBeGreaterThan(0);
    }
  });

  it("counts every listen", async () => {
    expect(await fetchListenCount()).toBeGreaterThan(0);
  });
});

describe("github", () => {
  it("still finds my commits without a token", async () => {
    const commits = await fetchCommits();
    expect(commits.length).toBeGreaterThan(0);
    for (const c of commits) expect(c.date).toMatch(ISO_DAY);
  });

  it("still serves a year of the contributions calendar our parser reads", async () => {
    const days = await fetchContributions();
    expect(days.length).toBeGreaterThanOrEqual(365);
    expect(days.length).toBeLessThanOrEqual(372);
    for (const d of days) {
      expect(d.date).toMatch(ISO_DAY);
      expect(Number.isInteger(d.count) && d.count >= 0).toBe(true);
      expect([0, 1, 2, 3, 4]).toContain(d.level);
      // a day with contributions is shaded, and one without is not.
      expect(d.count > 0).toBe(d.level > 0);
    }
    // consecutive days, ending around today.
    for (let i = 1; i < days.length; i++) {
      expect(Date.parse(days[i].date) - Date.parse(days[i - 1].date)).toBe(DAY_MS);
    }
    expect(Math.abs(Date.parse(days.at(-1)!.date) - Date.now())).toBeLessThan(3 * DAY_MS);
  });
});

describe("anilist", () => {
  it("still answers my list updates in the shape we parse, newest first", async () => {
    const updates = await fetchListUpdates(Date.now() - 365 * DAY_MS);
    // a quiet year is possible; the shape check needs at least one update.
    expect(updates.length).toBeGreaterThan(0);
    for (const u of updates) {
      expect(u.at).toBeGreaterThan(Date.now() - 366 * DAY_MS);
      expect(u.status).toMatch(/^[a-z ]+$/);
      expect(["ANIME", "MANGA"]).toContain(u.type);
      expect(u.title.length).toBeGreaterThan(0);
      if (u.url) expect(u.url).toMatch(/^https:\/\/anilist\.co\//);
      if (u.image) expect(u.image).toMatch(/^https:\/\//);
    }
    for (let i = 1; i < updates.length; i++) expect(updates[i].at).toBeLessThanOrEqual(updates[i - 1].at);
  });
});

describe("turnstile siteverify, through POST /api/comments", () => {
  // automod is faked as safe: workers ai has no binding here, and without one it
  // holds every comment. cloudflare's documented test keys: https://developers.cloudflare.com/turnstile/troubleshooting/testing/
  const ALWAYS_PASS = "1x0000000000000000000000000000000AA";
  const ALWAYS_FAIL = "2x0000000000000000000000000000000AA";
  const DUMMY_TOKEN = "XXXX.DUMMY.TOKEN.XXXX";
  const comment = { page: "/about", name: "Live test", body: "hello", token: DUMMY_TOKEN };

  it("accepts a comment when siteverify passes", async () => {
    const db = freshEnv({ TURNSTILE_SECRET: ALWAYS_PASS, AI: fakeAi() });
    const res = await call(postComment, "/api/comments", { body: comment });
    expect(res.status).toBe(201);
    expect(db.rows("SELECT name FROM comments")).toEqual([{ name: "Live test" }]);
  });

  it("refuses a comment when siteverify fails", async () => {
    const db = freshEnv({ TURNSTILE_SECRET: ALWAYS_FAIL, AI: fakeAi() });
    const res = await call(postComment, "/api/comments", { body: comment });
    expect(res.status).toBe(403);
    expect(db.rows("SELECT * FROM comments")).toEqual([]);
  });
});

describe.skipIf(!process.env.LIVE_DISCORD_WEBHOOK_URL)("discord webhook", () => {
  it("accepts the notification payload", async () => {
    freshEnv({ TURNSTILE_SECRET: "1x0000000000000000000000000000000AA", AI: fakeAi() });
    env.DISCORD_WEBHOOK_URL = process.env.LIVE_DISCORD_WEBHOOK_URL;
    const errors: unknown[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => errors.push(args);
    try {
      const res = await call(postComment, "/api/comments", {
        body: { page: "/live-test", name: "Live test", body: "test notification from npm run test:live", token: "XXXX.DUMMY.TOKEN.XXXX" },
      });
      expect(res.status).toBe(201);
      await settleWaitUntil();
    } finally {
      console.error = original;
    }
    expect(errors).toEqual([]);
  });
});
