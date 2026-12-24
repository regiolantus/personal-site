// listenbrainz client (src/server/listenbrainz.ts): latest listen, pages of listens, listen count.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { json, mockFetch, type FetchMock } from "../helpers/fetch";

type Client = typeof import("../../src/server/listenbrainz");

const API = "https://api.listenbrainz.org/1/user/regiolantus";
const PLAYING = `${API}/playing-now`;
const LISTENS = `${API}/listens`;

const REC = "0f3bd2fa-3b0c-4fc4-8a8b-2c6b7c3f5a11";
const REL = "a1b2c3d4-e5f6-4789-8abc-def012345678";

let net: FetchMock;
// a fresh client per test: its pacer remembers rate-limit holds.
let lb: Client;
beforeEach(async () => {
  net = mockFetch();
  vi.resetModules();
  lb = await import("../../src/server/listenbrainz");
});

function payload(listens: unknown[]) {
  return { payload: { count: listens.length, listens } };
}

function listen(extra: Record<string, unknown> = {}, meta: Record<string, unknown> = {}) {
  return {
    listened_at: 1_780_000_000,
    track_metadata: {
      artist_name: "Radiohead",
      track_name: "Reckoner",
      release_name: "In Rainbows",
      ...meta,
    },
    ...extra,
  };
}

describe("fetchLatestListen", () => {
  it("prefers the song playing now", async () => {
    net.on(PLAYING, payload([listen({ playing_now: true, listened_at: undefined }, { track_name: "Now" })]));
    net.on(LISTENS, payload([listen({}, { track_name: "Before" })]));
    const got = await lb.fetchLatestListen();
    expect(got).toMatchObject({ name: "Now", nowPlaying: true, playedAt: null });
  });

  it("falls back to the last listen with its time", async () => {
    net.on(PLAYING, payload([]));
    net.on(LISTENS, payload([listen()]));
    expect(await lb.fetchLatestListen()).toEqual({
      name: "Reckoner",
      artist: "Radiohead",
      album: "In Rainbows",
      url: null,
      nowPlaying: false,
      playedAt: new Date(1_780_000_000 * 1000).toISOString(),
      coverArt: null,
      deezerId: null,
    });
  });

  it("asks for one recent listen and sends a user agent", async () => {
    net.on(PLAYING, payload([]));
    net.on(LISTENS, payload([]));
    await lb.fetchLatestListen();
    const recent = net.calls(LISTENS)[0];
    expect(new URL(recent.url).searchParams.get("count")).toBe("1");
    expect(recent.headers.get("User-Agent")).toBe("regiolantus-personal-site/1.0 ( https://site.regiolantus.workers.dev )");
  });

  it("returns null for an account with no listens", async () => {
    net.on(PLAYING, payload([]));
    net.on(LISTENS, {});
    expect(await lb.fetchLatestListen()).toBeNull();
  });

  it("uses the other endpoint when one fails", async () => {
    net.on(PLAYING, json({ error: "down" }, 500));
    net.on(LISTENS, payload([listen()]));
    expect((await lb.fetchLatestListen())?.name).toBe("Reckoner");
  });

  it("throws only when both endpoints fail, naming both failures", async () => {
    net.on(PLAYING, json({}, 503));
    net.on(LISTENS, () => {
      throw new TypeError("fetch failed");
    });
    await expect(lb.fetchLatestListen()).rejects.toThrow(
      "listenbrainz unreachable: listenbrainz /playing-now error 503; fetch failed"
    );
  });

  it("throws when nothing plays and the last listen fails, rather than reporting no listens", async () => {
    net.on(PLAYING, payload([]));
    net.on(LISTENS, json({}, 503));
    await expect(lb.fetchLatestListen()).rejects.toThrow("listenbrainz unreachable: listenbrainz /listens?count=1 error 503");
  });

  it("gives up on a call that hangs, and tries the other endpoint", async () => {
    const timer = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(timer.signal);
    net.on(PLAYING, (req) => new Promise((_, reject) => req.signal.addEventListener("abort", () => reject(req.signal.reason))));
    net.on(LISTENS, payload([listen()]));
    const got = lb.fetchLatestListen();
    await vi.waitFor(() => expect(net.calls(PLAYING)).toHaveLength(1));
    timer.abort(new DOMException("timed out", "TimeoutError"));
    expect((await got)?.name).toBe("Reckoner");
    // both calls fit in the 30s workers give background work.
    expect(timeout.mock.calls).toEqual([[12_000], [12_000]]);
  });

  it("says when listenbrainz rate limits, and makes no call until the window resets", async () => {
    net.on(PLAYING, json({}, 429, { "X-RateLimit-Reset-In": "7" }));
    net.on(LISTENS, payload([listen()]));
    await expect(lb.fetchLatestListen()).rejects.toThrow(
      "listenbrainz unreachable: listenbrainz rate limited, resets in 7s; listenbrainz: would wait 7s for a free slot"
    );
    expect(net.calls(LISTENS)).toHaveLength(0);
  });

  it("holds calls when the window is spent, even on a good answer", async () => {
    net.on(PLAYING, json({ payload: { listens: [] } }, 200, { "X-RateLimit-Remaining": "0", "X-RateLimit-Reset-In": "9" }));
    net.on(LISTENS, payload([listen()]));
    // nothing playing, and the last listen must wait 9s: past the 5s a call may wait.
    await expect(lb.fetchLatestListen()).rejects.toThrow("listenbrainz unreachable: listenbrainz: would wait 9s for a free slot");
    expect(net.calls(LISTENS)).toHaveLength(0);
  });

  it("reports a 429 without the reset header, and goes on calling", async () => {
    net.on(PLAYING, json({}, 429));
    net.on(LISTENS, json({}, 429));
    await expect(lb.fetchLatestListen()).rejects.toThrow(/rate limited; listenbrainz rate limited$/);
  });

  it("asks for the last listen only when nothing is playing", async () => {
    net.on(PLAYING, payload([listen({ playing_now: true, listened_at: undefined })]));
    net.on(LISTENS, payload([listen()]));
    await lb.fetchLatestListen();
    expect(net.calls(LISTENS)).toHaveLength(0);
  });

  it("calls listenbrainz's bot check page a block, not a listen", async () => {
    const page = () => new Response("<!DOCTYPE html><title>Verifying your browser</title>", { headers: { "Content-Type": "text/html; charset=utf-8" } });
    net.on(PLAYING, page);
    net.on(LISTENS, page);
    await expect(lb.fetchLatestListen()).rejects.toThrow(/likely its bot check/);
  });

  it("links the origin url when it is http(s)", async () => {
    net.on(PLAYING, payload([]));
    net.on(LISTENS, payload([listen({}, { additional_info: { origin_url: "https://open.spotify.com/track/abc" } })]));
    expect((await lb.fetchLatestListen())?.url).toBe("https://open.spotify.com/track/abc");
  });

  it.each(["javascript:alert(1)", "data:text/html,hi", "ftp://x"])("ignores an origin url of %s", async (origin) => {
    net.on(PLAYING, payload([]));
    net.on(LISTENS, payload([listen({}, { additional_info: { origin_url: origin } })]));
    expect((await lb.fetchLatestListen())?.url).toBeNull();
  });

  it("falls back to the musicbrainz recording page", async () => {
    net.on(PLAYING, payload([]));
    net.on(LISTENS, payload([listen({}, { mbid_mapping: { recording_mbid: REC } })]));
    expect((await lb.fetchLatestListen())?.url).toBe(`https://musicbrainz.org/recording/${REC}`);
  });

  it("ignores a malformed recording mbid", async () => {
    net.on(PLAYING, payload([]));
    net.on(LISTENS, payload([listen({}, { mbid_mapping: { recording_mbid: "../../etc" } })]));
    expect((await lb.fetchLatestListen())?.url).toBeNull();
  });

  it("builds cover art archive urls from the release mbid", async () => {
    net.on(PLAYING, payload([]));
    net.on(LISTENS, payload([listen({}, { mbid_mapping: { caa_release_mbid: REL } })]));
    expect((await lb.fetchLatestListen())?.coverArt).toBe(`https://coverartarchive.org/release/${REL}/front-250`);
  });

  it("links the cover's archive.org file when listenbrainz names the image", async () => {
    net.on(PLAYING, payload([]));
    net.on(LISTENS, payload([listen({}, { mbid_mapping: { caa_release_mbid: REL, caa_id: 34865753702 } })]));
    expect((await lb.fetchLatestListen())?.coverArt).toBe(
      `https://archive.org/download/mbid-${REL}/mbid-${REL}-34865753702_thumb250.jpg`
    );
  });

  it.each(["1/../../x", -1, 1.5, null])("ignores a malformed image id of %j", async (caa_id) => {
    net.on(PLAYING, payload([]));
    net.on(LISTENS, payload([listen({}, { mbid_mapping: { caa_release_mbid: REL, caa_id } })]));
    expect((await lb.fetchLatestListen())?.coverArt).toBe(`https://coverartarchive.org/release/${REL}/front-250`);
  });

  it("ignores a malformed release mbid", async () => {
    net.on(PLAYING, payload([]));
    net.on(LISTENS, payload([listen({}, { mbid_mapping: { caa_release_mbid: "nope" } })]));
    expect((await lb.fetchLatestListen())?.coverArt).toBeNull();
  });

  it.each([
    ["https://www.deezer.com/track/3135556", 3135556],
    ["https://deezer.com/track/42", 42],
    ["https://www.deezer.com/fr/track/7", 7],
    ["https://www.deezer.com/album/99", null],
    ["https://evil.test/deezer.com/track/1", null],
  ])("reads the deezer id from url rel %s", async (url, id) => {
    net.on(PLAYING, payload([]));
    net.on(LISTENS, payload([listen({}, { mbid_mapping: { url_rels: [{ type: "streaming", url }] } })]));
    expect((await lb.fetchLatestListen())?.deezerId).toBe(id);
  });

  it("gives an empty album when there is no release", async () => {
    net.on(PLAYING, payload([]));
    net.on(LISTENS, payload([listen({}, { release_name: undefined })]));
    expect((await lb.fetchLatestListen())?.album).toBe("");
  });
});

describe("fetchListens", () => {
  const times = async (range: { minTs?: number; maxTs?: number }, count: number) =>
    (await lb.fetchListens(range, count)).listens.map((l) => l.at);

  it("returns listens newest first and skips listens without a time", async () => {
    net.on(LISTENS, payload([listen({ listened_at: 30 }), listen({ listened_at: undefined }), listen({ listened_at: 10 })]));
    expect(await times({}, 3)).toEqual([30, 10]);
  });

  it("caps the page size at the api's maximum", async () => {
    net.on(LISTENS, payload([]));
    await lb.fetchListens({}, 5000);
    expect(new URL(net.requests[0].url).searchParams.get("count")).toBe(String(lb.MAX_LISTENS_PER_PAGE));
  });

  it("sends min_ts when given, ignoring max_ts", async () => {
    net.on(LISTENS, payload([]));
    await lb.fetchListens({ minTs: 100, maxTs: 200 }, 10);
    const q = new URL(net.requests[0].url).searchParams;
    expect(q.get("min_ts")).toBe("100");
    expect(q.has("max_ts")).toBe(false);
  });

  it("sends max_ts without min_ts", async () => {
    net.on(LISTENS, payload([]));
    await lb.fetchListens({ maxTs: 200 }, 10);
    const q = new URL(net.requests[0].url).searchParams;
    expect(q.get("max_ts")).toBe("200");
    expect(q.has("min_ts")).toBe(false);
  });

  it("throws on an http error", async () => {
    net.on(LISTENS, json({}, 500));
    await expect(lb.fetchListens({}, 10)).rejects.toThrow("error 500");
  });

  it("names the first artist: musicbrainz's, else the scrobbler's list, else the credit line", async () => {
    net.on(
      LISTENS,
      payload([
        listen({}, { artist_name: "A & B", mbid_mapping: { artists: [{ artist_credit_name: "A" }, { artist_credit_name: "B" }] } }),
        listen({}, { artist_name: "C, D", additional_info: { artist_names: ["C", "D"] } }),
        listen({}, { artist_name: "  E  " }),
        listen({}, { artist_name: "" }),
      ])
    );
    const { listens } = await lb.fetchListens({}, 10);
    expect(listens.map((l) => l.artist)).toEqual(["A", "C", "E", "Unknown artist"]);
  });

  it("caps long artist names", async () => {
    net.on(LISTENS, payload([listen({}, { artist_name: "x".repeat(500) })]));
    expect((await lb.fetchListens({}, 1)).listens[0].artist).toHaveLength(200);
  });

  it("reads track length from duration_ms, else duration in seconds, dropping unbelievable ones", async () => {
    net.on(
      LISTENS,
      payload([
        listen({}, { additional_info: { duration_ms: 200_000 } }),
        listen({}, { additional_info: { duration: 180 } }),
        listen({}, { additional_info: { duration_ms: 0 } }),
        listen({}, { additional_info: { duration_ms: 3 * 3_600_000 } }),
        listen({}, { additional_info: { duration_ms: "200000" } }),
        listen(),
      ])
    );
    const { listens } = await lb.fetchListens({}, 10);
    expect(listens.map((l) => l.ms)).toEqual([200_000, 180_000, null, null, null, null]);
  });

  it("passes on the account's first listen time", async () => {
    net.on(LISTENS, { payload: { listens: [], oldest_listen_ts: 1_544_838_152 } });
    expect((await lb.fetchListens({}, 1)).firstListen).toBe(1_544_838_152);
  });

  it("has no first listen time when the api leaves it out", async () => {
    net.on(LISTENS, payload([]));
    expect((await lb.fetchListens({}, 1)).firstListen).toBeNull();
  });
});

describe("fetchListenCount", () => {
  it("returns the account's listen count", async () => {
    net.on(`${API}/listen-count`, { payload: { count: 222_448 } });
    expect(await lb.fetchListenCount()).toBe(222_448);
  });

  it("throws when the count is missing", async () => {
    net.on(`${API}/listen-count`, { payload: {} });
    await expect(lb.fetchListenCount()).rejects.toThrow("no count");
  });

  it("throws on an http error", async () => {
    net.on(`${API}/listen-count`, json({}, 500));
    await expect(lb.fetchListenCount()).rejects.toThrow("error 500");
  });
});

describe("fetchTopArtists", () => {
  const STATS = "https://api.listenbrainz.org/1/stats/user/";

  it("asks for anyone's all-time top artists, as many as listenbrainz gives", async () => {
    net.on(STATS, json({ payload: { artists: [
      { artist_name: "Radiohead", listen_count: 40, artist_mbids: [] },
      { artist_name: "Broken", listen_count: "many" },
      { artist_name: "Nobody", listen_count: 0 },
    ] } }));
    expect(await lb.fetchTopArtists("some one")).toEqual([{ name: "Radiohead", listens: 40 }]);
    const req = net.calls(STATS)[0];
    expect(req.url).toBe(`${STATS}some%20one/artists?range=all_time&count=1000`);
    expect(req.headers.get("User-Agent")).toMatch(/^regiolantus-personal-site\/1\.0 \( https:\/\/site\.regiolantus\.workers\.dev \)$/);
  });

  it.each([
    [404, "not-found"],
    [204, "no-stats"],
    [429, "rate-limited"],
    [500, "failed"],
  ])("names a %s as %s", async (status, kind) => {
    net.on(STATS, () => new Response(status === 204 ? null : "{}", { status, headers: { "Content-Type": "application/json" } }));
    await expect(lb.fetchTopArtists("x")).rejects.toMatchObject({ kind });
  });

  it("names the bot check page as blocked", async () => {
    net.on(STATS, () => new Response("<html>", { headers: { "Content-Type": "text/html" } }));
    await expect(lb.fetchTopArtists("x")).rejects.toMatchObject({ kind: "blocked" });
  });
});
