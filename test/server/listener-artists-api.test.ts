// GET /api/listener-artists (src/pages/api/listener-artists.ts): a listenbrainz
// user's top artists for the taste comparison, asked for by the worker and kept an hour.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ListenerArtistsResponse } from "../../src/types/music-taste";
import { call, freshEnv, quietErrors } from "../helpers/api";
import { json, mockFetch, type FetchMock } from "../helpers/fetch";

const STATS = "https://api.listenbrainz.org/1/stats/user/";
const NOW = Date.parse("2026-06-15T18:00:00Z");

let net: FetchMock;
beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  freshEnv();
  net = mockFetch();
});
afterEach(() => vi.useRealTimers());

function stats(...artists: [string, number][]) {
  return json({ payload: { artists: artists.map(([artist_name, listen_count]) => ({ artist_name, listen_count })) } });
}

async function route() {
  return (await import("../../src/pages/api/listener-artists")).GET;
}

async function get(GET: Awaited<ReturnType<typeof route>>, user: string | null) {
  const res = await call(GET, user === null ? "/api/listener-artists" : `/api/listener-artists?${new URLSearchParams({ user })}`);
  return { res, body: (await res.json()) as ListenerArtistsResponse };
}

describe("GET /api/listener-artists", () => {
  it("sends the user's top artists and lets browsers keep them an hour", async () => {
    net.on(`${STATS}some%20one/artists`, stats(["Radiohead", 40], ["Zutomayo", 3]));
    const { res, body } = await get(await route(), "  some one ");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=3600");
    expect(body).toEqual({
      user: "some one",
      artists: [
        { name: "Radiohead", listens: 40 },
        { name: "Zutomayo", listens: 3 },
      ],
    });
  });

  it("asks listenbrainz once an hour per name", async () => {
    net.on(STATS, stats(["Radiohead", 40]));
    const GET = await route();
    await get(GET, "a");
    await get(GET, "a");
    expect(net.calls(STATS)).toHaveLength(1);
    vi.setSystemTime(NOW + 61 * 60_000);
    await get(GET, "a");
    expect(net.calls(STATS)).toHaveLength(2);
  });

  it.each([null, "", "x".repeat(65), "a/b", "tab\there"])("turns away the name %j without asking listenbrainz", async (user) => {
    const { res, body } = await get(await route(), user);
    expect(res.status).toBe(400);
    expect(body.problem).toBe("bad-name");
    expect(net.requests).toHaveLength(0);
  });

  it("says when there is no such user, and remembers it", async () => {
    net.on(STATS, () => new Response("{}", { status: 404, headers: { "Content-Type": "application/json" } }));
    const GET = await route();
    const { res, body } = await get(GET, "ghost");
    expect(res.status).toBe(404);
    expect(body).toEqual({ user: "ghost", artists: [], problem: "not-found" });
    await get(GET, "ghost");
    expect(net.calls(STATS)).toHaveLength(1);
  });

  it("says when listenbrainz has no stats yet, or no listens", async () => {
    net.on(`${STATS}new/`, () => new Response(null, { status: 204 }));
    net.on(`${STATS}quiet/`, stats());
    const GET = await route();
    expect((await get(GET, "new")).body.problem).toBe("no-stats");
    expect((await get(GET, "quiet")).body.problem).toBe("no-listens");
  });

  it("does not keep a block or a rate limit, and asks again next time", async () => {
    net.on(STATS, () => new Response("<html>", { headers: { "Content-Type": "text/html" } }));
    const GET = await route();
    const { res, body } = await get(GET, "a");
    expect(res.status).toBe(502);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(body.problem).toBe("blocked");

    net.on(STATS, json({}, 429, { "X-RateLimit-Reset-In": "1" }));
    const limited = await get(GET, "a");
    expect(limited.res.status).toBe(503);
    expect(limited.body.problem).toBe("rate-limited");
    expect(net.calls(STATS)).toHaveLength(2);
  });

  it("logs failures it cannot name", async () => {
    const errors = quietErrors();
    net.on(STATS, json({}, 500));
    const { res, body } = await get(await route(), "a");
    expect(res.status).toBe(502);
    expect(body.problem).toBe("failed");
    expect(errors).toHaveBeenCalledOnce();
  });
});
