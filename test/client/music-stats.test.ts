// the /music stats (src/scripts/music-stats.ts) on the rendered MusicStats
// component, fed faked /api/music-stats answers.
import { beforeEach, describe, expect, it } from "vitest";
import type { MusicStatsResponse } from "../../src/types/music-stats";
import { json, mockFetch, type FetchMock } from "../helpers/fetch";
import { $, mountFixture, runScript } from "./dom";

let net: FetchMock;
beforeEach(() => {
  net = mockFetch();
});

function stats(extra: Partial<MusicStatsResponse> = {}): MusicStatsResponse {
  return {
    since: "2025-06-15",
    fullYear: true,
    timeZone: "America/New_York",
    total: 31_204,
    hours: 1_650,
    dailyAverage: 85.3,
    activeDays: 360,
    days: 366,
    longestStreak: { days: 112, start: "2026-03-03", end: "2026-06-22" },
    currentStreak: 12,
    busiestDay: { date: "2026-08-04", listens: 203 },
    months: [
      { month: "2026-05", listens: 2_000 },
      { month: "2026-06", listens: 4_000 },
      { month: "2026-07", listens: 1_000 },
    ],
    topArtists: [
      { name: "Lucy Bedroque", listens: 800 },
      { name: "Radiohead", listens: 200 },
    ],
    artists: 1_204,
    artistPeriods: [
      { days: 7, artists: 40, top: [{ name: "Zutomayo", listens: 90 }] },
      { days: 30, artists: 0, top: [] },
    ],
    allTime: { listens: 222_448, since: "2018-12-14" },
    ...extra,
  };
}

async function start(answer: Response): Promise<void> {
  net.on((u) => u.pathname === "/api/music-stats", answer);
  mountFixture("music-stats");
  await runScript(() => import("../../src/scripts/music-stats"));
}

const root = () => document.querySelector<HTMLElement>("[data-music-stats]");
const tile = (stat: string) => root()!.querySelector<HTMLElement>(`.ms-tile[data-stat="${stat}"]`);
const tileText = (stat: string) => [$(".ms-value", tile(stat)!).textContent, $(".ms-label", tile(stat)!).textContent];

describe("the music stats", () => {
  it("fills the headline numbers", async () => {
    await start(json(stats()));
    expect(root()!.hasAttribute("aria-busy")).toBe(false);
    expect(tileText("total")).toEqual(["31,204", "listens in the last year"]);
    expect(tileText("hours")).toEqual(["≈ 1,650", "hours of music"]);
    expect(tileText("average")).toEqual(["85.3", "listens a day, on average"]);
    expect(tileText("streak")).toEqual(["112 days", "longest streak, Mar 3 – Jun 22, 2026"]);
    expect(tileText("busiest")).toEqual(["203", "listens on my busiest day, Aug 4, 2026"]);
    expect(tileText("all-time")).toEqual(["222,448", "listens since Dec 2018"]);
    expect($(".ms-note").textContent).toBe("Music on 360 of 366 days · 12 days in a row so far");
  });

  it("says since when while the year is still filling", async () => {
    await start(json(stats({ fullYear: false, since: "2026-05-01" })));
    expect(tileText("total")[1]).toBe("listens since May 1, 2026");
    expect($(".ms-artists .ms-sub").textContent).toBe("Out of 1,204 artists since May 1, 2026");
  });

  it("drops the tiles it has no number for", async () => {
    await start(json(stats({ hours: null, allTime: null, longestStreak: null, busiestDay: null, currentStreak: 0 })));
    expect(tile("hours")).toBeNull();
    expect(tile("all-time")).toBeNull();
    expect(tile("streak")).toBeNull();
    expect(tile("busiest")).toBeNull();
    expect(tile("total")).not.toBeNull();
    expect($(".ms-note").textContent).toBe("Music on 360 of 366 days");
  });

  it("shows both years of a streak that spans new year", async () => {
    await start(json(stats({ longestStreak: { days: 40, start: "2025-12-20", end: "2026-01-28" } })));
    expect(tileText("streak")[1]).toBe("longest streak, Dec 20, 2025 – Jan 28, 2026");
  });

  it("draws the top artists as bars against the first", async () => {
    await start(json(stats()));
    const rows = [...root()!.querySelectorAll<HTMLElement>(".ms-bar-row")];
    expect(rows.map((r) => $(".ms-name", r).textContent)).toEqual(["Lucy Bedroque", "Radiohead"]);
    expect(rows.map((r) => $(".ms-count", r).textContent)).toEqual(["800 listens", "200 listens"]);
    expect(rows.map((r) => $(".ms-bar", r).style.getPropertyValue("--w"))).toEqual(["100%", "25%"]);
  });

  it("draws a column per month, with words for screen readers", async () => {
    await start(json(stats()));
    const cols = [...root()!.querySelectorAll<HTMLElement>(".ms-col")];
    expect(cols.map((c) => $(".ms-col-label", c).textContent)).toEqual(["May", "Jun", "Jul"]);
    expect(cols.map((c) => $(".ms-col-bar", c).style.getPropertyValue("--h"))).toEqual(["50%", "100%", "25%"]);
    expect(cols.map((c) => $(".visually-hidden", c).textContent)).toEqual([
      "May 2026: 2,000 listens",
      "June 2026: 4,000 listens",
      "July 2026 so far: 1,000 listens",
    ]);
    expect($(".ms-months .ms-sub").textContent).toBe("Busiest month: June 2026, 4,000 listens");
    // three months fill the last three of twelve slots.
    expect(cols[0].style.gridColumnStart).toBe("10");
  });

  it("shows a month's words on hover", async () => {
    await start(json(stats()));
    const col = root()!.querySelectorAll<HTMLElement>(".ms-col")[1];
    $(".ms-col-bar", col).dispatchEvent(new Event("pointerover", { bubbles: true }));
    const tip = $(".ms-months .hm-tip");
    expect(tip.hidden).toBe(false);
    expect(tip.textContent).toBe("June 2026: 4,000 listens");
    $(".ms-cols").dispatchEvent(new Event("pointerleave"));
    expect(tip.hidden).toBe(true);
  });

  it("offers the shorter periods and the year in a menu, the year chosen", async () => {
    await start(json(stats()));
    const select = $<HTMLSelectElement>(".ms-period select");
    expect($(".ms-period").hidden).toBe(false);
    expect([...select.options].map((o) => o.text)).toEqual(["Last 7 days", "Last 30 days", "Last year"]);
    expect(select.selectedOptions[0].text).toBe("Last year");
    expect($(".ms-artists .ms-sub").textContent).toBe("Out of 1,204 artists in the last year");
  });

  it("redraws the artists for the period picked", async () => {
    await start(json(stats()));
    const select = $<HTMLSelectElement>(".ms-period select");
    select.value = "0";
    select.dispatchEvent(new Event("change"));
    expect($(".ms-artists .ms-sub").textContent).toBe("Out of 40 artists in the last 7 days");
    expect([...root()!.querySelectorAll(".ms-name")].map((n) => n.textContent)).toEqual(["Zutomayo"]);

    select.value = "1";
    select.dispatchEvent(new Event("change"));
    expect($(".ms-artists .ms-sub").textContent).toBe("No listens in the last 30 days");
    expect(root()!.querySelectorAll(".ms-bar-row")).toHaveLength(0);

    select.value = "2";
    select.dispatchEvent(new Event("change"));
    expect(root()!.querySelectorAll(".ms-bar-row")).toHaveLength(2);
  });

  it("reads longer periods in months, and a young tally's year by its start", async () => {
    await start(json(stats({ fullYear: false, artistPeriods: [{ days: 180, artists: 1, top: [{ name: "A", listens: 1 }] }] })));
    expect([...$<HTMLSelectElement>(".ms-period select").options].map((o) => o.text)).toEqual(["Last 6 months", "Since Jun 15"]);
  });

  it("hides the menu with no shorter periods", async () => {
    await start(json(stats({ artistPeriods: [] })));
    expect($(".ms-period").hidden).toBe(true);
  });

  it("drops the artists card when it has none", async () => {
    await start(json(stats({ topArtists: [], artists: 0 })));
    expect(root()!.querySelector(".ms-artists")).toBeNull();
    expect(root()!.querySelector(".ms-months")).not.toBeNull();
  });

  it("removes itself with no listens", async () => {
    await start(json(stats({ since: null, total: 0 })));
    expect(root()).toBeNull();
  });

  it("removes itself when the api fails", async () => {
    await start(json({ ...stats(), error: "Could not load listens" }, 500));
    expect(root()).toBeNull();
  });
});
