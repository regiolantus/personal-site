// github contributions (src/server/github.ts) and the /api/github-activity route
// built on it: calendar parsing, caching, and stale answers on failure.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HeatmapResponse } from "../../src/types/heatmap";
import { call, quietErrors } from "../helpers/api";
import { cancellable, mockFetch, type FetchMock } from "../helpers/fetch";

const CALENDAR = "https://github.com/users/regiolantus/contributions";

/** github's calendar markup for the given days, in table order (weekday rows). */
function calendarHtml(days: { date: string; count: number; level: number }[]): string {
  const cells = days.map((d, i) => {
    const id = `contribution-day-component-${i % 7}-${Math.floor(i / 7)}`;
    const text =
      d.count === 0
        ? `No contributions on ${d.date}.`
        : `${d.count.toLocaleString("en-US")} contribution${d.count === 1 ? "" : "s"} on ${d.date}.`;
    return (
      `<td tabindex="0" data-ix="${i}" aria-selected="false" aria-describedby="contribution-graph-legend-level-${d.level}" ` +
      `style="width: 10px" data-date="${d.date}" id="${id}" data-level="${d.level}" role="gridcell" ` +
      `data-view-component="true" class="ContributionCalendar-day"></td>\n` +
      `<tool-tip id="tooltip-${i}" for="${id}" popover="manual" data-direction="n" data-type="label" ` +
      `data-view-component="true" class="sr-only position-absolute">${text}</tool-tip>`
    );
  });
  return `<div class="js-calendar-graph"><table><tbody><tr>${cells.join("\n")}</tr></tbody></table></div>`;
}

let net: FetchMock;
beforeEach(() => {
  vi.resetModules();
  net = mockFetch();
});

describe("fetchContributions", () => {
  async function load() {
    return (await import("../../src/server/github")).fetchContributions();
  }

  it("reads date, count and level for each day, sorted by date", async () => {
    net.on(CALENDAR, new Response(calendarHtml([
      { date: "2026-01-03", count: 5, level: 3 },
      { date: "2026-01-01", count: 0, level: 0 },
      { date: "2026-01-02", count: 1, level: 1 },
    ])));
    expect(await load()).toEqual([
      { date: "2026-01-01", count: 0, level: 0 },
      { date: "2026-01-02", count: 1, level: 1 },
      { date: "2026-01-03", count: 5, level: 3 },
    ]);
  });

  it("reads counts with thousands separators", async () => {
    net.on(CALENDAR, new Response(calendarHtml([{ date: "2026-01-01", count: 1234, level: 4 }])));
    expect((await load())[0].count).toBe(1234);
  });

  it("sends a user agent and asks for html", async () => {
    net.on(CALENDAR, new Response(calendarHtml([{ date: "2026-01-01", count: 0, level: 0 }])));
    await load();
    expect(net.requests[0].headers.get("User-Agent")).toBe("regiolantus-personal-site/1.0 ( https://site.regiolantus.workers.dev )");
    expect(net.requests[0].headers.get("Accept")).toBe("text/html");
  });

  it("clamps an unknown level to 0 and skips cells with a bad date", async () => {
    const html = calendarHtml([
      { date: "2026-01-01", count: 2, level: 9 },
      { date: "not-a-date", count: 1, level: 1 },
    ]);
    net.on(CALENDAR, new Response(html));
    expect(await load()).toEqual([{ date: "2026-01-01", count: 2, level: 0 }]);
  });

  it("counts 0 for a cell without a tooltip", async () => {
    net.on(CALENDAR, new Response(`<td data-date="2026-01-01" id="x" data-level="2"></td>`));
    expect(await load()).toEqual([{ date: "2026-01-01", count: 0, level: 2 }]);
  });

  it("throws on an http error", async () => {
    net.on(CALENDAR, new Response("rate limited", { status: 429 }));
    await expect(load()).rejects.toThrow("github contributions error 429");
  });

  it("throws when the page has no calendar (markup changed)", async () => {
    net.on(CALENDAR, new Response("<html><body>Something else</body></html>"));
    await expect(load()).rejects.toThrow("no days found");
  });
});

describe("GET /api/github-activity", () => {
  afterEach(() => vi.useRealTimers());

  async function route() {
    return import("../../src/pages/api/github-activity");
  }

  const days = [
    { date: "2026-01-01", count: 2, level: 1 },
    { date: "2026-01-02", count: 3, level: 2 },
  ];

  it("returns the days and their total, cached for an hour", async () => {
    net.on(CALENDAR, new Response(calendarHtml(days)));
    const { GET } = await route();
    const res = await call(GET, "/api/github-activity");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=3600");
    expect(await res.json()).toEqual({ days, total: 5 });
  });

  it("reuses one answer for an hour per isolate", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-01-03T00:00:00Z") });
    net.on(CALENDAR, () => new Response(calendarHtml(days)));
    const { GET } = await route();
    await call(GET, "/api/github-activity");
    vi.setSystemTime(Date.now() + 59 * 60_000);
    await call(GET, "/api/github-activity");
    expect(net.calls(CALENDAR)).toHaveLength(1);
    vi.setSystemTime(Date.now() + 2 * 60_000);
    await call(GET, "/api/github-activity");
    expect(net.calls(CALENDAR)).toHaveLength(2);
  });

  it("shares one upstream request between concurrent visitors", async () => {
    net.on(CALENDAR, () => new Response(calendarHtml(days)));
    const { GET } = await route();
    const answers = await Promise.all([1, 2, 3].map(() => call(GET, "/api/github-activity")));
    expect(answers.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(net.calls(CALENDAR)).toHaveLength(1);
  });

  it("still answers visitors who joined a load that died with the visitor who started it", async () => {
    quietErrors();
    const starterFetch = cancellable();
    net.on(CALENDAR, starterFetch.handler);
    const { GET } = await route();
    const starter = call(GET, "/api/github-activity");
    const joiner = call(GET, "/api/github-activity");
    await vi.waitFor(() => expect(net.calls(CALENDAR)).toHaveLength(1));

    net.on(CALENDAR, () => new Response(calendarHtml(days)));
    starterFetch.cancel();
    expect((await starter).status).toBe(502);
    const res = await joiner;
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ days, total: 5 });
  });

  it("answers 502 with an empty heatmap when github fails and nothing is cached", async () => {
    const errors = quietErrors();
    net.on(CALENDAR, new Response("", { status: 500 }));
    const { GET } = await route();
    const res = await call(GET, "/api/github-activity");
    expect(res.status).toBe(502);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect((await res.json()) as HeatmapResponse).toEqual({ days: [], total: 0, error: "Could not load contributions" });
    expect(errors).toHaveBeenCalledWith(expect.stringMatching(/^github-activity: Error: .*500/));
  });

  it("serves the stale answer when github fails after expiry", async () => {
    quietErrors();
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-01-03T00:00:00Z") });
    net.on(CALENDAR, new Response(calendarHtml(days)));
    const { GET } = await route();
    await call(GET, "/api/github-activity");
    vi.setSystemTime(Date.now() + 2 * 60 * 60_000);
    net.on(CALENDAR, new Response("", { status: 500 }));
    const res = await call(GET, "/api/github-activity");
    expect(res.status).toBe(200);
    expect(((await res.json()) as HeatmapResponse).total).toBe(5);
  });

  it("answers other methods with 405", async () => {
    const { ALL } = await route();
    const res = await call(ALL, "/api/github-activity", { method: "POST" });
    expect(res.status).toBe(405);
    expect(res.headers.get("Allow")).toBe("GET");
  });
});
