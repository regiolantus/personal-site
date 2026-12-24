// /api/now-playing (listenbrainz + deezer) and /api/preview (deezer clip redirect).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NowPlayingResponse } from "../../src/types/now-playing";
import { call, freshEnv, quietErrors } from "../helpers/api";
import { pendingWaitUntil, settleWaitUntil } from "../helpers/cloudflare-workers";
import type { TestD1Database } from "../helpers/d1";
import { cancellable, json, mockFetch, type FetchMock } from "../helpers/fetch";

const LB = "https://api.listenbrainz.org/1/user/regiolantus";
const PLAYING = `${LB}/playing-now`;
const LISTENS = `${LB}/listens`;
const SEARCH = "https://api.deezer.com/search";
const TRACK = "https://api.deezer.com/track/";

const REL = "a1b2c3d4-e5f6-4789-8abc-def012345678";

let net: FetchMock;
let db: TestD1Database;

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-06-15T12:00:00Z") });
  db = freshEnv();
  net = mockFetch();
});
afterEach(() => vi.useRealTimers());

function lbListen(meta: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
  return {
    payload: {
      listens: [
        {
          listened_at: 1_781_524_800,
          track_metadata: { artist_name: "Radiohead", track_name: "Reckoner", release_name: "In Rainbows", ...meta },
          ...extra,
        },
      ],
    },
  };
}

function deezerTrack(id: number, title = "Reckoner", artist = "Radiohead") {
  return {
    id,
    title,
    link: `https://www.deezer.com/track/${id}`,
    preview: `https://cdnt-preview.dzcdn.net/${id}.mp3`,
    artist: { name: artist },
    album: { cover_medium: `https://cdn-images.dzcdn.net/${id}.jpg` },
  };
}

async function nowPlaying(): Promise<{ res: Response; body: NowPlayingResponse }> {
  const { GET } = await import("../../src/pages/api/now-playing");
  const res = await call(GET, "/api/now-playing");
  return { res, body: (await res.json()) as NowPlayingResponse };
}

describe("GET /api/now-playing", () => {
  it("joins the latest listen with its deezer search match", async () => {
    net.on(PLAYING, { payload: { listens: [] } });
    net.on(LISTENS, lbListen({ mbid_mapping: { caa_release_mbid: REL } }));
    net.on(SEARCH, { data: [deezerTrack(77)] });
    const { res, body } = await nowPlaying();
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=30");
    expect(body).toEqual({
      track: {
        name: "Reckoner",
        artist: "Radiohead",
        album: "In Rainbows",
        url: "https://www.deezer.com/track/77",
        // deezer's cover wins over the cover art archive's.
        image: "https://cdn-images.dzcdn.net/77.jpg",
        nowPlaying: false,
        playedAt: new Date(1_781_524_800_000).toISOString(),
        preview: { deezerId: 77 },
      },
    });
  });

  it("uses the exact deezer track musicbrainz links, without searching", async () => {
    net.on(PLAYING, { payload: { listens: [] } });
    net.on(LISTENS, lbListen({ mbid_mapping: { url_rels: [{ type: "streaming", url: "https://www.deezer.com/track/555" }] } }));
    net.on(`${TRACK}555`, deezerTrack(555));
    const { body } = await nowPlaying();
    expect(body.track?.preview).toEqual({ deezerId: 555 });
    expect(net.calls(SEARCH)).toHaveLength(0);
  });

  it("searches when the linked deezer track has no preview", async () => {
    net.on(PLAYING, { payload: { listens: [] } });
    net.on(LISTENS, lbListen({ mbid_mapping: { url_rels: [{ type: "x", url: "https://www.deezer.com/track/555" }] } }));
    net.on(`${TRACK}555`, { error: { code: 800, message: "no data" } });
    net.on(SEARCH, { data: [deezerTrack(9)] });
    expect((await nowPlaying()).body.track?.preview).toEqual({ deezerId: 9 });
  });

  it("keeps the listen's own link over deezer's", async () => {
    net.on(PLAYING, { payload: { listens: [] } });
    net.on(LISTENS, lbListen({ additional_info: { origin_url: "https://open.spotify.com/track/x" } }));
    net.on(SEARCH, { data: [deezerTrack(1)] });
    expect((await nowPlaying()).body.track?.url).toBe("https://open.spotify.com/track/x");
  });

  it("falls back to cover art archive art and no preview when deezer has no match", async () => {
    net.on(PLAYING, { payload: { listens: [] } });
    net.on(LISTENS, lbListen({ mbid_mapping: { caa_release_mbid: REL } }));
    net.on(SEARCH, { data: [] });
    const { body } = await nowPlaying();
    expect(body.track).toMatchObject({
      image: `https://coverartarchive.org/release/${REL}/front-250`,
      preview: null,
      url: null,
    });
  });

  it("marks a song still playing", async () => {
    net.on(PLAYING, lbListen({}, { playing_now: true, listened_at: undefined }));
    net.on(LISTENS, lbListen({ track_name: "Older" }));
    net.on(SEARCH, { data: [] });
    expect((await nowPlaying()).body.track).toMatchObject({ name: "Reckoner", nowPlaying: true, playedAt: null });
  });

  it("returns a null track for an account with no listens", async () => {
    net.on(PLAYING, { payload: { listens: [] } });
    net.on(LISTENS, { payload: { listens: [] } });
    expect((await nowPlaying()).body).toEqual({ track: null });
  });

  it("still answers when deezer is down, and retries deezer next time", async () => {
    const errors = quietErrors();
    net.on(PLAYING, { payload: { listens: [] } });
    net.on(LISTENS, lbListen());
    net.on(SEARCH, json({}, 503));
    const { GET } = await import("../../src/pages/api/now-playing");
    const first = (await (await call(GET, "/api/now-playing")).json()) as NowPlayingResponse;
    expect(first.track?.preview).toBeNull();
    expect(errors).toHaveBeenCalled();

    vi.setSystemTime(Date.now() + 31_000);
    net.on(SEARCH, { data: [deezerTrack(3)] });
    await call(GET, "/api/now-playing");
    await settleWaitUntil();
    const second = (await (await call(GET, "/api/now-playing")).json()) as NowPlayingResponse;
    expect(second.track?.preview).toEqual({ deezerId: 3 });
  });

  it("reuses an answer for 30 seconds", async () => {
    net.on(PLAYING, { payload: { listens: [] } });
    net.on(LISTENS, () => json(lbListen()));
    net.on(SEARCH, { data: [] });
    const { GET } = await import("../../src/pages/api/now-playing");
    await call(GET, "/api/now-playing");
    vi.setSystemTime(Date.now() + 29_000);
    await call(GET, "/api/now-playing");
    expect(net.calls(LISTENS)).toHaveLength(1);
    vi.setSystemTime(Date.now() + 2_000);
    await call(GET, "/api/now-playing");
    await settleWaitUntil();
    expect(net.calls(LISTENS)).toHaveLength(2);
  });

  it("answers with the saved song while listenbrainz hangs, then with the new one", async () => {
    net.on(PLAYING, { payload: { listens: [] } });
    net.on(LISTENS, lbListen({ track_name: "Old" }));
    net.on(SEARCH, { data: [] });
    await nowPlaying();
    vi.setSystemTime(Date.now() + 31_000);

    let answer!: (res: Response) => void;
    net.on(LISTENS, () => new Promise<Response>((resolve) => (answer = resolve)));
    const during = await nowPlaying();
    expect(during.body.track?.name).toBe("Old");
    // the browser must ask again rather than keep the old song.
    expect(during.res.headers.get("Cache-Control")).toBe("no-store");

    await vi.waitFor(() => expect(net.calls(LISTENS)).toHaveLength(2));
    answer(json(lbListen({ track_name: "New" })));
    await settleWaitUntil();
    const after = await nowPlaying();
    expect(after.body.track?.name).toBe("New");
    expect(after.res.headers.get("Cache-Control")).toBe("public, max-age=30");
  });

  it("answers a new isolate from D1 without calling listenbrainz", async () => {
    net.on(PLAYING, { payload: { listens: [] } });
    net.on(LISTENS, lbListen());
    net.on(SEARCH, { data: [] });
    await nowPlaying();
    vi.resetModules();
    expect((await nowPlaying()).body.track?.name).toBe("Reckoner");
    expect(net.calls(LISTENS)).toHaveLength(1);
  });

  it("starts one refresh per 30 seconds across isolates, even when it fails", async () => {
    quietErrors();
    net.on(PLAYING, { payload: { listens: [] } });
    net.on(LISTENS, lbListen());
    net.on(SEARCH, { data: [] });
    await nowPlaying();

    vi.setSystemTime(Date.now() + 60_000);
    net.on(LISTENS, json({}, 503));
    for (let i = 0; i < 3; i++) {
      vi.resetModules();
      expect((await nowPlaying()).body.track?.name).toBe("Reckoner");
      await settleWaitUntil();
    }
    expect(net.calls(LISTENS)).toHaveLength(2);
    vi.setSystemTime(Date.now() + 30_000);
    await nowPlaying();
    await settleWaitUntil();
    expect(net.calls(LISTENS)).toHaveLength(3);
  });

  it("stops calling a saved song live once it has likely ended", async () => {
    net.on(PLAYING, lbListen({}, { playing_now: true, listened_at: undefined }));
    net.on(SEARCH, { data: [] });
    const savedAt = Date.now();
    await nowPlaying();
    net.on(PLAYING, () => new Promise<Response>(() => {}));
    vi.setSystemTime(savedAt + 9 * 60_000);
    expect((await nowPlaying()).body.track).toMatchObject({ nowPlaying: true, playedAt: null });
    vi.setSystemTime(savedAt + 11 * 60_000);
    expect((await nowPlaying()).body.track).toMatchObject({ nowPlaying: false, playedAt: new Date(savedAt).toISOString() });
  });

  it("still answers when D1 is down", async () => {
    const errors = quietErrors();
    db.failOn(/latest_listen/);
    net.on(PLAYING, { payload: { listens: [] } });
    net.on(LISTENS, lbListen());
    net.on(SEARCH, { data: [] });
    const { res, body } = await nowPlaying();
    expect(res.status).toBe(200);
    expect(body.track?.name).toBe("Reckoner");
    expect(errors).toHaveBeenCalledTimes(2);
  });

  it("remembers a song's deezer match across listenbrainz refreshes", async () => {
    net.on(PLAYING, { payload: { listens: [] } });
    net.on(LISTENS, () => json(lbListen()));
    net.on(SEARCH, { data: [deezerTrack(4)] });
    const { GET } = await import("../../src/pages/api/now-playing");
    await call(GET, "/api/now-playing");
    vi.setSystemTime(Date.now() + 60_000);
    await call(GET, "/api/now-playing");
    await settleWaitUntil();
    expect(net.calls(LISTENS)).toHaveLength(2);
    expect(net.calls(SEARCH)).toHaveLength(1);
  });

  it("remembers a song with no match too", async () => {
    net.on(PLAYING, { payload: { listens: [] } });
    net.on(LISTENS, () => json(lbListen()));
    net.on(SEARCH, { data: [] });
    const { GET } = await import("../../src/pages/api/now-playing");
    await call(GET, "/api/now-playing");
    vi.setSystemTime(Date.now() + 60_000);
    await call(GET, "/api/now-playing");
    await settleWaitUntil();
    expect(net.calls(LISTENS)).toHaveLength(2);
    expect(net.calls(SEARCH)).toHaveLength(1);
  });

  it("shares one upstream request between concurrent visitors", async () => {
    net.on(PLAYING, { payload: { listens: [] } });
    net.on(LISTENS, () => json(lbListen()));
    net.on(SEARCH, { data: [] });
    const { GET } = await import("../../src/pages/api/now-playing");
    await Promise.all([1, 2, 3, 4].map(() => call(GET, "/api/now-playing")));
    expect(net.calls(LISTENS)).toHaveLength(1);
  });

  it("hands the shared upstream load to waitUntil, so it outlives the visitor who started it", async () => {
    net.on(PLAYING, { payload: { listens: [] } });
    net.on(LISTENS, lbListen());
    net.on(SEARCH, { data: [] });
    await settleWaitUntil();
    await nowPlaying();
    expect(pendingWaitUntil()).toBe(1);
  });

  // the production bug: a visitor left mid-load, workers cancelled their request and
  // its listenbrainz fetches, and every visitor sharing that load got a 502.
  it("still answers visitors who joined a load that died with the visitor who started it", async () => {
    const errors = quietErrors();
    const starterFetches = cancellable();
    net.on(PLAYING, starterFetches.handler);
    net.on(SEARCH, { data: [] });
    const { GET } = await import("../../src/pages/api/now-playing");

    const starter = call(GET, "/api/now-playing");
    const joiners = [call(GET, "/api/now-playing"), call(GET, "/api/now-playing")];
    await vi.waitFor(() => expect(net.calls(PLAYING)).toHaveLength(1));

    // the starter's request is gone, so its next fetch fails too; the retry's succeed.
    let listens = 0;
    net.on(PLAYING, { payload: { listens: [] } });
    net.on(LISTENS, () => (++listens === 1 ? Promise.reject(new Error("Network connection lost.")) : json(lbListen())));
    starterFetches.cancel();

    // nobody is left to read the starter's answer; the others get the song.
    expect((await starter).status).toBe(502);
    for (const res of await Promise.all(joiners)) {
      expect(res.status).toBe(200);
      expect(((await res.json()) as NowPlayingResponse).track?.name).toBe("Reckoner");
    }
    // one retry, shared by both joiners.
    expect(net.calls(LISTENS)).toHaveLength(2);
    expect(errors).toHaveBeenCalledWith(
      "now-playing: Error: listenbrainz unreachable: Network connection lost.; Network connection lost."
    );
  });

  it("answers 502 when listenbrainz is down and nothing is cached", async () => {
    const errors = quietErrors();
    net.on(PLAYING, json({}, 503));
    net.on(LISTENS, json({}, 503));
    const { res, body } = await nowPlaying();
    expect(res.status).toBe(502);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(body).toEqual({ track: null, error: "Could not load listens" });
    // the status codes reach the logs, not just a stack trace.
    expect(errors).toHaveBeenCalledExactlyOnceWith(
      "now-playing: Error: listenbrainz unreachable: listenbrainz /playing-now error 503; listenbrainz /listens?count=1 error 503"
    );
  });

  it("serves the stale answer when listenbrainz goes down later", async () => {
    quietErrors();
    net.on(PLAYING, { payload: { listens: [] } });
    net.on(LISTENS, lbListen());
    net.on(SEARCH, { data: [] });
    const { GET } = await import("../../src/pages/api/now-playing");
    await call(GET, "/api/now-playing");
    vi.setSystemTime(Date.now() + 60_000);
    net.on(PLAYING, json({}, 503));
    net.on(LISTENS, json({}, 503));
    // before the failed refresh, and after it.
    for (let i = 0; i < 2; i++) {
      const res = await call(GET, "/api/now-playing");
      await settleWaitUntil();
      expect(res.status).toBe(200);
      expect(((await res.json()) as NowPlayingResponse).track?.name).toBe("Reckoner");
    }
  });

  it("answers other methods with 405", async () => {
    const { ALL } = await import("../../src/pages/api/now-playing");
    const res = await call(ALL, "/api/now-playing", { method: "POST" });
    expect(res.status).toBe(405);
    expect(res.headers.get("Allow")).toBe("GET");
  });
});

describe("GET /api/preview", () => {
  async function preview(query: string) {
    const { GET } = await import("../../src/pages/api/preview");
    return call(GET, `/api/preview${query}`);
  }

  it("redirects to a fresh clip url", async () => {
    net.on(`${TRACK}3135556`, deezerTrack(3135556));
    const res = await preview("?id=3135556");
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe("https://cdnt-preview.dzcdn.net/3135556.mp3");
    expect(res.headers.get("Cache-Control")).toBe("private, max-age=300");
  });

  it.each(["", "?id=", "?id=abc", "?id=-1", "?id=1.5", "?id=1e5", `?id=${"9".repeat(21)}`, "?id=1%2F..%2Fsearch"])(
    "refuses id %j with 400 without calling deezer",
    async (query) => {
      const res = await preview(query);
      expect(res.status).toBe(400);
      expect(await res.text()).toBe("Invalid id");
      expect(net.requests).toHaveLength(0);
    }
  );

  it("answers 404 when deezer has no preview", async () => {
    net.on(TRACK, { error: { code: 800, message: "no data" } });
    const res = await preview("?id=1");
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("No preview");
  });

  it("answers 502 when deezer fails", async () => {
    quietErrors();
    net.on(TRACK, json({}, 500));
    const res = await preview("?id=1");
    expect(res.status).toBe(502);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("answers other methods with 405", async () => {
    const { ALL } = await import("../../src/pages/api/preview");
    const res = await call(ALL, "/api/preview?id=1", { method: "POST" });
    expect(res.status).toBe(405);
    expect(res.headers.get("Allow")).toBe("GET");
  });
});
