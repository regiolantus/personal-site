// the heatmap cards (src/scripts/heatmap.ts) on the rendered Anki and GitHub
// components, including a push to the real /api/anki route showing up on the card.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HeatmapDay, HeatmapResponse } from "../../src/types/heatmap";
import { call, freshEnv } from "../helpers/api";
import { json, mockFetch, type FetchMock } from "../helpers/fetch";
import { $, flush, mountFixture, runScript } from "./dom";

const load = () => import("../../src/scripts/heatmap");
const DAY_MS = 86_400_000;

let net: FetchMock;
/** happy-dom has no document.fonts. */
const loadFont = vi.fn<(font: string, text: string) => Promise<object[]>>();

beforeEach(() => {
  net = mockFetch();
  loadFont.mockReset().mockResolvedValue([{}]);
  Object.defineProperty(document, "fonts", { configurable: true, value: { load: loadFont } });
});

/** `n` consecutive days from `start`, counts from `count(i)`. */
function makeDays(start: string, n: number, count: (i: number) => number = () => 0): HeatmapDay[] {
  return Array.from({ length: n }, (_, i) => {
    const c = count(i);
    return {
      date: new Date(Date.parse(start) + i * DAY_MS).toISOString().slice(0, 10),
      count: c,
      level: c === 0 ? 0 : Math.min(4, c),
    };
  });
}

function serve(endpoint: string, body: HeatmapResponse | (() => Response)) {
  net.on((u) => u.pathname === endpoint, typeof body === "function" ? body : json(body));
}

async function mountAnki(body: HeatmapResponse | (() => Response)) {
  mountFixture("anki-heatmap");
  serve("/api/anki", body);
  await runScript(load);
}

const card = () => document.querySelector<HTMLElement>("[data-heatmap='/api/anki']");
const cells = () => [...card()!.querySelectorAll<HTMLElement>(".hm-grid .hm-cell")];
const months = () => [...card()!.querySelectorAll<HTMLElement>(".hm-grid .hm-month")];

describe("rendering", () => {
  it("draws one cell per day with its level", async () => {
    const days = makeDays("2025-06-16", 365, (i) => i % 5);
    await mountAnki({ days, total: 730 });
    expect(cells()).toHaveLength(365);
    expect(cells().map((c) => Number(c.dataset.level))).toEqual(days.map((d) => d.level));
    expect(card()!.hasAttribute("aria-busy")).toBe(false);
  });

  it("starts the grid on a sunday, one column per week", async () => {
    // 2025-06-16 is a monday: one empty slot before it.
    await mountAnki({ days: makeDays("2025-06-16", 14, () => 1), total: 14 });
    // [row, column]; grid row 1 is the month labels, so sunday is row 2.
    const at = (c: HTMLElement) => c.style.gridArea.split("/").map((n) => Number(n.trim()));
    const [monday, tuesday, , , , saturday, sunday] = cells();
    expect(at(monday)).toEqual([3, 1]);
    expect(at(tuesday)).toEqual([4, 1]);
    expect(at(saturday)).toEqual([8, 1]);
    expect(at(sunday)).toEqual([2, 2]);
    expect($(".hm-body", card()!).style.getPropertyValue("--weeks")).toBe("3");
  });

  it("writes the total with the unit", async () => {
    await mountAnki({ days: makeDays("2026-01-01", 10, () => 1), total: 12345 });
    expect($(".hm-total", card()!).textContent).toBe("12,345 reviews in the last year");
  });

  it("uses the singular for one", async () => {
    await mountAnki({ days: makeDays("2026-01-01", 10, (i) => (i === 3 ? 1 : 0)), total: 1 });
    expect($(".hm-total", card()!).textContent).toBe("1 review in the last year");
  });

  it("summarizes active days, the busiest day and the highlights", async () => {
    const days = makeDays("2026-03-01", 10, (i) => [0, 2, 0, 9, 1, 0, 0, 0, 0, 0][i]);
    await mountAnki({ days, total: 12, highlights: ["Streak: 3 days", "40 h studied"] });
    expect($(".hm-summary", card()!).textContent).toBe(
      "Active on 3 days · Busiest: 9 on Mar 4 · Streak: 3 days · 40 h studied"
    );
  });

  it("says when nothing happened this year", async () => {
    await mountAnki({ days: makeDays("2026-01-01", 30), total: 0 });
    expect($(".hm-summary", card()!).textContent).toBe("Nothing yet this year");
  });

  it("describes each day in its tooltip, with study time when known", async () => {
    const days: HeatmapDay[] = [
      { date: "2026-06-13", count: 0, level: 0, minutes: 0 },
      { date: "2026-06-14", count: 1, level: 1, minutes: 45 },
      { date: "2026-06-15", count: 1200, level: 4, minutes: 80 },
      { date: "2026-06-16", count: 3, level: 2, minutes: 120 },
      { date: "2026-06-17", count: 2, level: 1 },
    ];
    await mountAnki({ days, total: 1206 });
    expect(cells().map((c) => c.dataset.tip)).toEqual([
      "No reviews on Sat, Jun 13, 2026",
      "1 review · 45 min on Sun, Jun 14, 2026",
      "1,200 reviews · 1 h 20 min on Mon, Jun 15, 2026",
      "3 reviews · 2 h on Tue, Jun 16, 2026",
      "2 reviews on Wed, Jun 17, 2026",
    ]);
  });

  it("never shifts dates by the browser's time zone", async () => {
    // a date read as local midnight west of utc would show the day before.
    await mountAnki({ days: [{ date: "2026-01-01", count: 1, level: 1 }], total: 1 });
    expect(cells()[0].dataset.tip).toBe("1 review on Thu, Jan 1, 2026");
  });

  describe("month labels", () => {
    it("labels each month once across a year", async () => {
      await mountAnki({ days: makeDays("2025-06-16", 365), total: 0 });
      expect(months().map((m) => m.textContent)).toEqual([
        "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar", "Apr", "May", "Jun",
      ]);
    });

    it("drops a partial first month too close to the next label", async () => {
      // starts monday jun 23: july's first week is only two columns later.
      await mountAnki({ days: makeDays("2025-06-23", 60), total: 0 });
      expect(months()[0].textContent).toBe("Jul");
    });

    it("pins a label near the end to the last week instead of overflowing", async () => {
      await mountAnki({ days: makeDays("2025-06-16", 365), total: 0 });
      const last = months().at(-1)!;
      expect(last.style.justifySelf).toBe("end");
      // 53 weeks: the label spans the last four columns, ending at the grid's edge.
      expect(last.style.gridColumn.replace(/\s/g, "")).toBe("50/54");
    });
  });
});

describe("tooltip", () => {
  it("shows a cell's description on hover and hides on leave", async () => {
    await mountAnki({ days: makeDays("2026-06-14", 3, () => 2), total: 6 });
    const tip = $(".hm-tip", card()!);
    const grid = $(".hm-grid", card()!);
    cells()[1].dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    expect(tip.hidden).toBe(false);
    expect(tip.textContent).toBe("2 reviews on Mon, Jun 15, 2026");
    grid.dispatchEvent(new PointerEvent("pointerleave"));
    expect(tip.hidden).toBe(true);
  });

  it("shows what the day was spent on, with covers", async () => {
    const item = (n: number) => ({ title: `Show ${n}`, image: `https://covers.test/${n}.png` });
    const days = makeDays("2026-06-14", 4, (i) => (i === 3 ? 0 : 2));
    days[0].items = [{ ...item(1), note: "Finished" }, { title: "<b>No cover</b>", image: null }];
    days[1].items = [1, 2, 3, 4, 5].map(item);
    days[3].items = [item(6)];
    await mountAnki({ days, total: 6 });
    const tip = $(".hm-tip", card()!);
    const hover = (i: number) => cells()[i].dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    const titles = () => [...tip.querySelectorAll(".hm-item-title")].map((t) => t.textContent);
    const covers = () => [...tip.querySelectorAll("img")].map((i) => i.src);

    hover(0);
    expect(tip.textContent).toContain("2 reviews on Sun, Jun 14, 2026");
    expect(titles()).toEqual(["Show 1", "<b>No cover</b>"]);
    expect(covers()).toEqual(["https://covers.test/1.png"]);
    expect($(".hm-item-note", tip).textContent).toBe("Finished");

    hover(1);
    expect(titles()).toEqual(["Show 1", "Show 2", "Show 3"]);
    expect(tip.textContent).toContain("and 2 more");

    // a day without items goes back to its text alone.
    hover(2);
    expect(tip.children).toHaveLength(0);

    // nothing counted, but something to show: only the date, not "No reviews".
    hover(3);
    expect(tip.firstChild!.textContent).toBe("Wed, Jun 17, 2026");
    expect(titles()).toEqual(["Show 6"]);
  });

  it("lists words without covers, and counts the ones left out", async () => {
    const days = makeDays("2026-06-14", 1, () => 2);
    Object.assign(days[0], {
      note: "84% remembered",
      about: "New words",
      items: [{ title: "爆発", note: "explosion", lang: "ja" }],
      more: 22,
    });
    await mountAnki({ days, total: 2 });
    const tip = $(".hm-tip", card()!);
    cells()[0].dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    expect(tip.firstChild!.textContent).toBe("2 reviews · 84% remembered on Sun, Jun 14, 2026");
    expect([...tip.querySelectorAll(".hm-item-note")].map((n) => n.textContent)).toEqual(["New words", "explosion", "and 22 more"]);
    expect($<HTMLElement>(".hm-item-title", tip).lang).toBe("ja");
    expect(tip.querySelector(".hm-item-cover")).toBeNull();
  });

  describe("japanese words", () => {
    const word = (title: string) => ({ title, note: "meaning", lang: "ja" });
    const hover = (i: number) => cells()[i].dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    const titles = () => [...card()!.querySelectorAll(".hm-tip .hm-item-title")].map((t) => t.textContent);

    it("loads the font for every word a tooltip can show at the start, so a hover loads none", async () => {
      const days = makeDays("2026-06-14", 3, () => 2);
      days[0].items = ["爆発", "発見", "猫", "犬"].map(word);
      days[1].items = [{ title: "Show 1", image: null }];
      days[2].items = [word("猫")];
      await mountAnki({ days, total: 6 });
      // not the fourth word, which is only counted, nor a character twice.
      expect(loadFont.mock.calls.map(([, text]) => text)).toEqual([..."爆発見猫"]);

      loadFont.mockClear();
      [0, 1, 2].forEach(hover);
      expect(loadFont).not.toHaveBeenCalled();
    });

    it("holds a day's words back until their font lands, then fills the open tooltip in", async () => {
      const land = new Map<string, () => void>();
      loadFont.mockImplementation((_, text) => new Promise((resolve) => land.set(text, () => resolve([{}]))));
      const days = makeDays("2026-06-14", 2, () => 2);
      days[0].items = [word("猫")];
      days[1].items = [word("犬")];
      await mountAnki({ days, total: 4 });
      const tip = $(".hm-tip", card()!);

      hover(0);
      expect(tip.textContent).toBe("2 reviews on Sun, Jun 14, 2026");
      // another day's font changes nothing here.
      land.get("犬")!();
      await flush();
      expect(titles()).toEqual([]);

      land.get("猫")!();
      await flush();
      expect(titles()).toEqual(["猫"]);
      hover(1);
      expect(titles()).toEqual(["犬"]);
    });

    it("takes what the first face lacks from the second, and shows the words when a font fails", async () => {
      loadFont.mockImplementation(async (font, text) => {
        if (text === "犬") throw new Error("offline");
        return font.includes("Oyatsupokke") ? [] : [{}];
      });
      const days = makeDays("2026-06-14", 2, () => 2);
      days[0].items = [word("罹")];
      days[1].items = [word("犬")];
      await mountAnki({ days, total: 4 });
      expect(loadFont).toHaveBeenCalledWith(expect.stringContaining("Lemi XiaoYu"), "罹");
      hover(0);
      expect(titles()).toEqual(["罹"]);
      hover(1);
      expect(titles()).toEqual(["犬"]);
    });
  });

  it("hides when hovering the grid between cells", async () => {
    await mountAnki({ days: makeDays("2026-06-14", 3, () => 2), total: 6 });
    const tip = $(".hm-tip", card()!);
    cells()[0].dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    months()[0]?.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    $(".hm-grid", card()!).dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    expect(tip.hidden).toBe(true);
  });

  it("hides when the grid scrolls", async () => {
    await mountAnki({ days: makeDays("2026-06-14", 3, () => 2), total: 6 });
    const tip = $(".hm-tip", card()!);
    cells()[0].dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    $(".hm-scroll", card()!).dispatchEvent(new Event("scroll"));
    expect(tip.hidden).toBe(true);
  });
});

describe("failure", () => {
  it.each<[string, () => Response]>([
    ["no days", () => json({ days: [], total: 0 })],
    ["a server error", () => json({ days: [], total: 0, error: "Could not load reviews" }, 500)],
    ["an error status with days", () => json({ days: makeDays("2026-01-01", 3), total: 0 }, 502)],
    ["a non-JSON answer", () => new Response("<html>bad gateway</html>", { status: 502 })],
    ["a network failure", () => { throw new TypeError("Failed to fetch"); }],
  ])("removes the card on %s", async (_, handler) => {
    await mountAnki(handler);
    expect(card()).toBeNull();
  });
});

it("fills every card on the page from its own endpoint", async () => {
  mountFixture("anki-heatmap", "github-heatmap");
  serve("/api/anki", { days: makeDays("2026-01-01", 5, () => 1), total: 5 });
  serve("/api/github-activity", { days: makeDays("2026-01-01", 7, () => 2), total: 14 });
  await runScript(load);
  const github = $("[data-heatmap='/api/github-activity']");
  expect(cells()).toHaveLength(5);
  expect(github.querySelectorAll(".hm-grid .hm-cell")).toHaveLength(7);
  expect($(".hm-total", github).textContent).toBe("14 contributions in the last year");
  expect($(".hm-total", card()!).textContent).toBe("5 reviews in the last year");
});

it("keeps one card when the other fails", async () => {
  mountFixture("anki-heatmap", "github-heatmap");
  serve("/api/anki", { days: makeDays("2026-01-01", 5, () => 1), total: 5 });
  serve("/api/github-activity", () => json({ days: [], total: 0, error: "x" }, 502));
  await runScript(load);
  expect(card()).not.toBeNull();
  expect(document.querySelector("[data-heatmap='/api/github-activity']")).toBeNull();
});

describe("the projects behind a day", () => {
  const SEARCH = "https://api.github.com/search/commits";
  const commit = (date: string, repo: string, message: string, owner = "regiolantus") => ({
    commit: { message, author: { date } },
    repository: { name: repo, owner: { login: owner } },
  });
  const github = () => $("[data-heatmap='/api/github-activity']");
  const searches = () => net.requests.filter((r) => r.url.startsWith(SEARCH));
  const tip = () => $<HTMLElement>(".hm-tip", github());
  const hover = (i: number) =>
    github().querySelectorAll(".hm-grid .hm-cell")[i].dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));

  async function mountGithub(commits: Response) {
    mountFixture("github-heatmap");
    serve("/api/github-activity", { days: makeDays("2026-06-14", 3, (i) => (i === 2 ? 0 : 2)), total: 4 });
    net.on((u) => u.href.startsWith(SEARCH), commits);
    await runScript(load);
  }

  it("asks github only once the card is pointed at, and fills the open tooltip in", async () => {
    await mountGithub(json({ items: [
      commit("2026-06-14T23:30:00.000-04:00", "nekomata", "add reminders\n\nmore about it"),
      commit("2026-06-16T10:00:00.000-04:00", "nekomata", "too new for the calendar"),
    ] }));
    expect(searches()).toHaveLength(0);

    hover(0);
    expect(tip().textContent).toBe("2 contributions on Sun, Jun 14, 2026");
    await vi.waitFor(() => expect(tip().querySelector(".hm-item-title")?.textContent).toBe("nekomata"));
    expect($(".hm-item-note", tip()).textContent).toBe("add reminders");

    // no commits, then no count: only the text.
    hover(1);
    expect(tip().children).toHaveLength(0);
    hover(2);
    expect(tip().textContent).toBe("No contributions on Tue, Jun 16, 2026");
    expect(searches()).toHaveLength(1);
  });

  it("keeps the counts when github refuses", async () => {
    await mountGithub(json({ message: "API rate limit exceeded" }, 403));
    hover(0);
    await vi.waitFor(() => expect(searches()).toHaveLength(1));
    await flush();
    expect(tip().hidden).toBe(false);
    expect(tip().textContent).toBe("2 contributions on Sun, Jun 14, 2026");
  });
});

describe("anki push to card, end to end", () => {
  const TOKEN = "tok";

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-06-15T12:00:00Z") });
    freshEnv({ ANKI_TOKEN: TOKEN });
  });
  afterEach(() => vi.useRealTimers());

  async function routeServesCard() {
    const { GET } = await import("../../src/pages/api/anki");
    net.on((u) => u.pathname === "/api/anki", () => call(GET, "/api/anki"));
  }

  async function push(body: unknown) {
    const { POST } = await import("../../src/pages/api/anki");
    const res = await call(POST, "/api/anki", { body, headers: { Authorization: `Bearer ${TOKEN}` } });
    expect(res.status).toBe(200);
  }

  it("hides the card before the first push", async () => {
    mountFixture("anki-heatmap");
    await routeServesCard();
    await runScript(load);
    expect(card()).toBeNull();
  });

  it("shows pushed reviews, then a later push's changes on reload", async () => {
    await push({
      from: "2026-06-13",
      days: [
        { date: "2026-06-13", reviews: 10, seconds: 600 },
        { date: "2026-06-14", reviews: 20, seconds: 1200 },
        { date: "2026-06-15", reviews: 30, seconds: 4800 },
      ],
    });
    mountFixture("anki-heatmap");
    await routeServesCard();
    await runScript(load);
    expect($(".hm-total", card()!).textContent).toBe("60 reviews in the last year");
    expect(cells()).toHaveLength(365);
    expect(cells().at(-1)!.dataset.tip).toBe("30 reviews · 1 h 20 min on Mon, Jun 15, 2026");
    expect($(".hm-summary", card()!).textContent).toBe("Active on 3 days · Busiest: 30 on Jun 15 · Streak: 3 days · 2 h studied");

    // anki later corrects today and drops yesterday.
    await push({ from: "2026-06-14", days: [{ date: "2026-06-15", reviews: 5, seconds: 300 }] });
    mountFixture("anki-heatmap");
    await runScript(load);
    expect($(".hm-total", card()!).textContent).toBe("15 reviews in the last year");
    expect(cells().at(-2)!.dataset.tip).toBe("No reviews on Sun, Jun 14, 2026");
    expect(cells().at(-1)!.dataset.tip).toBe("5 reviews · 5 min on Mon, Jun 15, 2026");
    await flush();
  });
});
