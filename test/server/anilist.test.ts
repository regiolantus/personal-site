// anilist list updates (src/server/anilist.ts) and the two routes sharing one load
// of them: /api/anilist-activity (the heatmap) and /api/anilist-recent (the card).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ListUpdate } from "../../src/server/anilist";
import { call, quietErrors } from "../helpers/api";
import { json, mockFetch, type FetchMock } from "../helpers/fetch";

const API = "https://graphql.anilist.co";
const DAY_MS = 86_400_000;
// 3 pm in new york: the same calendar day there and in utc.
const NOW = Date.parse("2026-12-12T20:00:00Z");

interface RawOptions {
  at?: string;
  status?: string;
  progress?: string | null;
  type?: "ANIME" | "MANGA";
  format?: string | null;
  english?: string | null;
  romaji?: string;
  episodes?: number | null;
  chapters?: number | null;
  image?: string | null;
  url?: string | null;
}

/** one ListActivity as anilist's graphql api answers it. */
function raw(o: RawOptions = {}) {
  return {
    createdAt: Math.floor(Date.parse(o.at ?? "2026-12-04T01:30:41Z") / 1000),
    status: o.status ?? "watched episode",
    progress: o.progress === undefined ? "1 - 2" : o.progress,
    media: {
      type: o.type ?? "ANIME",
      format: o.format === undefined ? "TV" : o.format,
      siteUrl: o.url === undefined ? "https://anilist.co/anime/99420" : o.url,
      episodes: o.episodes === undefined ? 12 : o.episodes,
      chapters: o.chapters === undefined ? null : o.chapters,
      title: { english: o.english === undefined ? "Girls' Last Tour" : o.english, romaji: o.romaji ?? "Shoujo Shuumatsu Ryokou" },
      coverImage: { large: o.image === undefined ? "https://s4.anilist.co/cover.png" : o.image },
    },
  };
}

function page(activities: unknown[], hasNextPage = false) {
  return { data: { Page: { pageInfo: { hasNextPage }, activities } } };
}

/** the graphql variables of each request sent, in order. */
async function variables(net: FetchMock): Promise<Record<string, number>[]> {
  return Promise.all(net.calls(API).map(async (r) => (await r.json()).variables));
}

let net: FetchMock;
beforeEach(() => {
  vi.resetModules();
  net = mockFetch();
});

afterEach(() => vi.useRealTimers());

async function server() {
  return import("../../src/server/anilist");
}

describe("fetchListUpdates", () => {
  it("reads each list update, newest first, preferring the english title", async () => {
    net.on(API, json(page([raw(), raw({ english: null, status: "completed", progress: null })])));
    const { fetchListUpdates } = await server();
    const updates = await fetchListUpdates(NOW - 365 * DAY_MS);
    expect(updates).toEqual([
      {
        at: Date.parse("2026-12-04T01:30:41Z"),
        status: "watched episode",
        progress: "1 - 2",
        type: "ANIME",
        format: "TV",
        title: "Girls' Last Tour",
        url: "https://anilist.co/anime/99420",
        image: "https://s4.anilist.co/cover.png",
        episodes: 12,
        chapters: null,
      },
      expect.objectContaining({ title: "Shoujo Shuumatsu Ryokou", status: "completed", progress: null }),
    ]);
  });

  it("asks for my account's list updates since the given time, as a json post", async () => {
    net.on(API, json(page([])));
    const { fetchListUpdates, ANILIST_USER_ID } = await server();
    await fetchListUpdates(NOW - 365 * DAY_MS);
    const [req] = net.calls(API);
    expect(req.method).toBe("POST");
    expect(req.headers.get("Content-Type")).toBe("application/json");
    const body = await req.json();
    expect(body.query).toMatch(/activities\(userId: \$userId, type: MEDIA_LIST, createdAt_greater: \$since, sort: ID_DESC\)/);
    expect(body.variables).toEqual({ userId: ANILIST_USER_ID, since: Math.floor((NOW - 365 * DAY_MS) / 1000), page: 1, perPage: 50 });
  });

  it("follows the pages until the last one", async () => {
    const answers = [page([raw({ progress: "3" })], true), page([raw({ progress: "2" })], true), page([raw({ progress: "1" })])];
    net.on(API, () => json(answers.shift()!));
    const { fetchListUpdates } = await server();
    const updates = await fetchListUpdates(NOW);
    expect(updates.map((u) => u.progress)).toEqual(["3", "2", "1"]);
    expect((await variables(net)).map((v) => v.page)).toEqual([1, 2, 3]);
  });

  it("stops after ten pages even if anilist says there are more", async () => {
    net.on(API, () => json(page([raw()], true)));
    const { fetchListUpdates } = await server();
    expect(await fetchListUpdates(NOW)).toHaveLength(10);
    expect(net.calls(API)).toHaveLength(10);
  });

  it("skips entries without media, a title or a known type, and drops non-https links", async () => {
    net.on(API, json(page([
      {},
      { createdAt: 1, status: "watched episode", media: null },
      raw({ english: null, romaji: "  " }),
      raw({ type: "NOVEL" as "MANGA" }),
      raw({ url: "javascript:alert(1)", image: "http://insecure.test/x.png" }),
    ])));
    const { fetchListUpdates } = await server();
    const updates = await fetchListUpdates(NOW);
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({ url: null, image: null });
  });

  it("throws on an http error", async () => {
    net.on(API, new Response("too many requests", { status: 429 }));
    const { fetchListUpdates } = await server();
    await expect(fetchListUpdates(NOW)).rejects.toThrow(/anilist error 429/);
  });

  it("throws on a graphql error", async () => {
    net.on(API, json({ data: null, errors: [{ message: "User not found" }] }));
    const { fetchListUpdates } = await server();
    await expect(fetchListUpdates(NOW)).rejects.toThrow(/User not found/);
  });

  it("throws on an answer without activities", async () => {
    net.on(API, json({ data: {} }));
    const { fetchListUpdates } = await server();
    await expect(fetchListUpdates(NOW)).rejects.toThrow(/no activities/);
  });
});

function update(o: Partial<ListUpdate> = {}): ListUpdate {
  return {
    at: Date.parse("2026-12-04T01:30:41Z"),
    status: "watched episode",
    progress: "1 - 2",
    type: "ANIME",
    format: "TV",
    title: "Girls' Last Tour",
    url: "https://anilist.co/anime/99420",
    image: "https://s4.anilist.co/cover.png",
    episodes: 12,
    chapters: null,
    ...o,
  };
}

describe("toHeatmap", () => {
  it("is empty without updates, so the card hides", async () => {
    const { toHeatmap } = await server();
    expect(toHeatmap([], NOW)).toEqual({ days: [], total: 0 });
  });

  it("counts episodes per day across a year ending today, in new york time", async () => {
    const { toHeatmap, WINDOW_DAYS } = await server();
    const { days, total } = toHeatmap([
      // 01:30 utc on dec 4 is still dec 3 in new york.
      update({ at: Date.parse("2026-12-04T01:30:41Z"), progress: "1 - 2" }),
      update({ at: Date.parse("2026-12-03T15:00:00Z"), progress: "5" }),
      update({ at: Date.parse("2026-11-28T18:00:00Z"), status: "rewatched episode", progress: "2 - 23" }),
    ], NOW);
    expect(days).toHaveLength(WINDOW_DAYS);
    expect(days[0].date).toBe("2025-12-13");
    expect(days.at(-1)!.date).toBe("2026-12-12");
    const byDate = Object.fromEntries(days.filter((d) => d.count).map((d) => [d.date, d.count]));
    expect(byDate).toEqual({ "2026-12-03": 3, "2026-11-28": 22 });
    expect(total).toBe(25);
  });

  it("shades busy days by quartile, 1 to 4", async () => {
    const { toHeatmap } = await server();
    const updates = [1, 2, 3, 4, 5, 6, 7, 8].map((n, i) =>
      update({ at: Date.parse(`2026-11-0${i + 1}T18:00:00Z`), progress: `1 - ${n}` })
    );
    const { days } = toHeatmap(updates, NOW);
    const levels = days.filter((d) => d.count).map((d) => d.level);
    expect(levels).toEqual([1, 1, 2, 2, 3, 3, 4, 4]);
  });

  it("notes finished titles and manga chapters read, which the episode count leaves out", async () => {
    const { toHeatmap } = await server();
    const heatmap = toHeatmap([
      update({ status: "completed", progress: null }),
      update({ status: "completed", progress: null, type: "MANGA" }),
      update({ status: "read chapter", progress: "10 - 19", type: "MANGA" }),
      update({ status: "plans to watch", progress: null }),
    ], NOW);
    expect(heatmap.total).toBe(0);
    expect(heatmap.highlights).toEqual(["Finished 2 titles", "10 manga chapters read"]);
  });

  it("counts a progress it cannot read as one episode", async () => {
    const { toHeatmap } = await server();
    expect(toHeatmap([update({ progress: "?" })], NOW).total).toBe(1);
  });
});

describe("toActivity", () => {
  it.each([
    ["watched episode", "1 - 2", "Watched episodes 1–2"],
    ["watched episode", "5", "Watched episode 5"],
    ["rewatched episode", "3 - 4", "Rewatched episodes 3–4"],
    ["read chapter", "12", "Read chapter 12"],
    ["watched episode", null, "Watched episode"],
    ["completed", null, "Finished"],
    ["plans to watch", null, "Planning to watch"],
    ["paused watching", null, "Paused"],
    ["dropped", "3", "Dropped"],
    ["something new", null, "Something new"],
  ])("words %s %s as %s", async (status, progress, action) => {
    const { toActivity } = await server();
    expect(toActivity(update({ status, progress })).action).toBe(action);
  });

  it.each([
    [{ format: "TV", episodes: 12 }, "TV · 12 episodes"],
    [{ format: "TV", episodes: 1 }, "TV · 1 episode"],
    [{ format: "MOVIE", episodes: 1 }, "Movie"],
    [{ format: "TV", episodes: null }, "TV"],
    [{ format: "MANGA", type: "MANGA" as const, chapters: 120, episodes: null }, "Manga · 120 chapters"],
    [{ format: null, episodes: null }, ""],
  ])("describes %o as %s", async (media, details) => {
    const { toActivity } = await server();
    expect(toActivity(update(media)).details).toBe(details);
  });

  it("carries the title, link, cover and time", async () => {
    const { toActivity } = await server();
    expect(toActivity(update())).toEqual({
      action: "Watched episodes 1–2",
      createdAt: "2026-12-04T01:30:41.000Z",
      title: "Girls' Last Tour",
      details: "TV · 12 episodes",
      url: "https://anilist.co/anime/99420",
      image: "https://s4.anilist.co/cover.png",
    });
  });
});

describe("the anilist routes", () => {
  async function routes() {
    const activity = await import("../../src/pages/api/anilist-activity");
    const recent = await import("../../src/pages/api/anilist-recent");
    return { activity: activity.GET, recent: recent.GET };
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  });

  it("answer the heatmap and the latest update, cached for ten minutes", async () => {
    net.on(API, () => json(page([raw(), raw({ at: "2026-11-28T18:00:00Z", progress: "2 - 23" })])));
    const { activity, recent } = await routes();

    const heat = await call(activity, "/api/anilist-activity");
    expect(heat.status).toBe(200);
    expect(heat.headers.get("Cache-Control")).toBe("public, max-age=600");
    const body = await heat.json();
    expect(body.total).toBe(24);
    expect(body.days).toHaveLength(365);

    const latest = await call(recent, "/api/anilist-recent");
    expect(latest.status).toBe(200);
    expect(latest.headers.get("Cache-Control")).toBe("public, max-age=600");
    expect((await latest.json()).activity).toMatchObject({ title: "Girls' Last Tour", action: "Watched episodes 1–2" });
  });

  it("share one load between them for ten minutes", async () => {
    net.on(API, () => json(page([raw()])));
    const { activity, recent } = await routes();
    await Promise.all([call(activity, "/api/anilist-activity"), call(recent, "/api/anilist-recent")]);
    expect(net.calls(API)).toHaveLength(1);
    vi.setSystemTime(NOW + 9 * 60_000);
    await call(recent, "/api/anilist-recent");
    expect(net.calls(API)).toHaveLength(1);
    vi.setSystemTime(NOW + 11 * 60_000);
    await call(activity, "/api/anilist-activity");
    expect(net.calls(API)).toHaveLength(2);
  });

  it("answer an empty heatmap and no activity for a quiet year", async () => {
    net.on(API, json(page([])));
    const { activity, recent } = await routes();
    expect(await (await call(activity, "/api/anilist-activity")).json()).toEqual({ days: [], total: 0 });
    expect(await (await call(recent, "/api/anilist-recent")).json()).toEqual({ activity: null });
  });

  it("serve the last answer when anilist fails later", async () => {
    const errors = quietErrors();
    net.on(API, json(page([raw()])));
    const { activity, recent } = await routes();
    await call(activity, "/api/anilist-activity");

    net.on(API, new Response("", { status: 500 }));
    vi.setSystemTime(NOW + 11 * 60_000);
    const heat = await call(activity, "/api/anilist-activity");
    expect(heat.status).toBe(200);
    expect((await heat.json()).total).toBe(2);
    const latest = await call(recent, "/api/anilist-recent");
    expect(latest.status).toBe(200);
    expect((await latest.json()).activity.title).toBe("Girls' Last Tour");
    expect(errors).toHaveBeenCalledWith(expect.stringMatching(/^anilist-activity: Error: anilist error 500/));
  });

  it("answer 502 when anilist fails and nothing is cached", async () => {
    const errors = quietErrors();
    net.on(API, new Response("", { status: 500 }));
    const { activity, recent } = await routes();

    const heat = await call(activity, "/api/anilist-activity");
    expect(heat.status).toBe(502);
    expect(heat.headers.get("Cache-Control")).toBe("no-store");
    expect(await heat.json()).toEqual({ days: [], total: 0, error: "Could not load anime" });

    const latest = await call(recent, "/api/anilist-recent");
    expect(latest.status).toBe(502);
    expect(await latest.json()).toEqual({ activity: null, error: "Could not load anime" });
    expect(errors).toHaveBeenCalledWith(expect.stringMatching(/^anilist-recent: /));
  });

  it("refuse other methods", async () => {
    const { ALL } = await import("../../src/pages/api/anilist-recent");
    const res = await call(ALL, "/api/anilist-recent", { method: "POST" });
    expect(res.status).toBe(405);
    expect(res.headers.get("Allow")).toBe("GET");
  });
});
