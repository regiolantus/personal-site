// listenbrainz client (src/server/listenbrainz.ts): latest listen, pages of listens, listen count.
import { beforeEach, describe, expect, it } from "vitest";
import { fetchLatestListen, fetchListenCount, fetchListens, MAX_LISTENS_PER_PAGE } from "../../src/server/listenbrainz";
import { json, mockFetch, type FetchMock } from "../helpers/fetch";

const API = "https://api.listenbrainz.org/1/user/regiolantus";
const PLAYING = `${API}/playing-now`;
const LISTENS = `${API}/listens`;

const REC = "0f3bd2fa-3b0c-4fc4-8a8b-2c6b7c3f5a11";
const REL = "a1b2c3d4-e5f6-4789-8abc-def012345678";

let net: FetchMock;
beforeEach(() => {
  net = mockFetch();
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
    const got = await fetchLatestListen();
    expect(got).toMatchObject({ name: "Now", nowPlaying: true, playedAt: null });
  });

  it("falls back to the last listen with its time", async () => {
    net.on(PLAYING, payload([]));
    net.on(LISTENS, payload([listen()]));
    expect(await fetchLatestListen()).toEqual({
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
    await fetchLatestListen();
    const recent = net.calls(LISTENS)[0];
    expect(new URL(recent.url).searchParams.get("count")).toBe("1");
    expect(recent.headers.get("User-Agent")).toBe("personal-site");
  });

  it("returns null for an account with no listens", async () => {
    net.on(PLAYING, payload([]));
    net.on(LISTENS, {});
    expect(await fetchLatestListen()).toBeNull();
  });

  it("uses the other endpoint when one fails", async () => {
    net.on(PLAYING, json({ error: "down" }, 500));
    net.on(LISTENS, payload([listen()]));
    expect((await fetchLatestListen())?.name).toBe("Reckoner");
  });

  it("throws only when both endpoints fail, naming both failures", async () => {
    net.on(PLAYING, json({}, 503));
    net.on(LISTENS, () => {
      throw new TypeError("fetch failed");
    });
    await expect(fetchLatestListen()).rejects.toThrow(
      "listenbrainz unreachable: listenbrainz /playing-now error 503; fetch failed"
    );
  });

  it("says when listenbrainz rate limits, and for how long", async () => {
    net.on(PLAYING, json({}, 429, { "X-RateLimit-Reset-In": "7" }));
    net.on(LISTENS, json({}, 429, { "X-RateLimit-Reset-In": "7" }));
    await expect(fetchLatestListen()).rejects.toThrow(
      "listenbrainz /listens?count=1 error 429 (rate limited, resets in 7s)"
    );
  });

  it("reports a 429 without the reset header as a plain error", async () => {
    net.on(PLAYING, json({}, 429));
    net.on(LISTENS, json({}, 429));
    await expect(fetchLatestListen()).rejects.toThrow(/error 429; .*error 429$/);
  });

  it("links the origin url when it is http(s)", async () => {
    net.on(PLAYING, payload([]));
    net.on(LISTENS, payload([listen({}, { additional_info: { origin_url: "https://open.spotify.com/track/abc" } })]));
    expect((await fetchLatestListen())?.url).toBe("https://open.spotify.com/track/abc");
  });

  it.each(["javascript:alert(1)", "data:text/html,hi", "ftp://x"])("ignores an origin url of %s", async (origin) => {
    net.on(PLAYING, payload([]));
    net.on(LISTENS, payload([listen({}, { additional_info: { origin_url: origin } })]));
    expect((await fetchLatestListen())?.url).toBeNull();
  });

  it("falls back to the musicbrainz recording page", async () => {
    net.on(PLAYING, payload([]));
    net.on(LISTENS, payload([listen({}, { mbid_mapping: { recording_mbid: REC } })]));
    expect((await fetchLatestListen())?.url).toBe(`https://musicbrainz.org/recording/${REC}`);
  });

  it("ignores a malformed recording mbid", async () => {
    net.on(PLAYING, payload([]));
    net.on(LISTENS, payload([listen({}, { mbid_mapping: { recording_mbid: "../../etc" } })]));
    expect((await fetchLatestListen())?.url).toBeNull();
  });

  it("builds cover art archive urls from the release mbid", async () => {
    net.on(PLAYING, payload([]));
    net.on(LISTENS, payload([listen({}, { mbid_mapping: { caa_release_mbid: REL } })]));
    expect((await fetchLatestListen())?.coverArt).toBe(`https://coverartarchive.org/release/${REL}/front-250`);
  });

  it("ignores a malformed release mbid", async () => {
    net.on(PLAYING, payload([]));
    net.on(LISTENS, payload([listen({}, { mbid_mapping: { caa_release_mbid: "nope" } })]));
    expect((await fetchLatestListen())?.coverArt).toBeNull();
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
    expect((await fetchLatestListen())?.deezerId).toBe(id);
  });

  it("gives an empty album when there is no release", async () => {
    net.on(PLAYING, payload([]));
    net.on(LISTENS, payload([listen({}, { release_name: undefined })]));
    expect((await fetchLatestListen())?.album).toBe("");
  });
});

describe("fetchListens", () => {
  const times = async (range: { minTs?: number; maxTs?: number }, count: number) =>
    (await fetchListens(range, count)).listens.map((l) => l.at);

  it("returns listens newest first and skips listens without a time", async () => {
    net.on(LISTENS, payload([listen({ listened_at: 30 }), listen({ listened_at: undefined }), listen({ listened_at: 10 })]));
    expect(await times({}, 3)).toEqual([30, 10]);
  });

  it("caps the page size at the api's maximum", async () => {
    net.on(LISTENS, payload([]));
    await fetchListens({}, 5000);
    expect(new URL(net.requests[0].url).searchParams.get("count")).toBe(String(MAX_LISTENS_PER_PAGE));
  });

  it("sends min_ts when given, ignoring max_ts", async () => {
    net.on(LISTENS, payload([]));
    await fetchListens({ minTs: 100, maxTs: 200 }, 10);
    const q = new URL(net.requests[0].url).searchParams;
    expect(q.get("min_ts")).toBe("100");
    expect(q.has("max_ts")).toBe(false);
  });

  it("sends max_ts without min_ts", async () => {
    net.on(LISTENS, payload([]));
    await fetchListens({ maxTs: 200 }, 10);
    const q = new URL(net.requests[0].url).searchParams;
    expect(q.get("max_ts")).toBe("200");
    expect(q.has("min_ts")).toBe(false);
  });

  it("throws on an http error", async () => {
    net.on(LISTENS, json({}, 429));
    await expect(fetchListens({}, 10)).rejects.toThrow("error 429");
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
    const { listens } = await fetchListens({}, 10);
    expect(listens.map((l) => l.artist)).toEqual(["A", "C", "E", "Unknown artist"]);
  });

  it("caps long artist names", async () => {
    net.on(LISTENS, payload([listen({}, { artist_name: "x".repeat(500) })]));
    expect((await fetchListens({}, 1)).listens[0].artist).toHaveLength(200);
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
    const { listens } = await fetchListens({}, 10);
    expect(listens.map((l) => l.ms)).toEqual([200_000, 180_000, null, null, null, null]);
  });

  it("passes on the account's first listen time", async () => {
    net.on(LISTENS, { payload: { listens: [], oldest_listen_ts: 1_544_838_152 } });
    expect((await fetchListens({}, 1)).firstListen).toBe(1_544_838_152);
  });

  it("has no first listen time when the api leaves it out", async () => {
    net.on(LISTENS, payload([]));
    expect((await fetchListens({}, 1)).firstListen).toBeNull();
  });
});

describe("fetchListenCount", () => {
  it("returns the account's listen count", async () => {
    net.on(`${API}/listen-count`, { payload: { count: 222_448 } });
    expect(await fetchListenCount()).toBe(222_448);
  });

  it("throws when the count is missing", async () => {
    net.on(`${API}/listen-count`, { payload: {} });
    await expect(fetchListenCount()).rejects.toThrow("no count");
  });

  it("throws on an http error", async () => {
    net.on(`${API}/listen-count`, json({}, 500));
    await expect(fetchListenCount()).rejects.toThrow("error 500");
  });
});
