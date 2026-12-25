// the /study stats (src/scripts/study-stats.ts) on the rendered StudyStats
// component, fed faked /api/study answers.
import { beforeEach, describe, expect, it } from "vitest";
import type { AnkiStats } from "../../src/types/anki";
import { json, mockFetch, type FetchMock } from "../helpers/fetch";
import { $, mountFixture, runScript } from "./dom";

let net: FetchMock;
beforeEach(() => {
  net = mockFetch();
});

function stats(extra: Partial<AnkiStats> = {}): AnkiStats {
  return {
    reviews: 19_818,
    seconds: 164_350,
    days: 66,
    since: "2023-06-07",
    busiest: { date: "2023-06-29", reviews: 1_321 },
    retention: { reviews: 1_980, passed: 1_618 },
    decks: [
      { name: "N3単語", total: 2_139, started: 1_464, mature: 857 },
      { name: "アニメ::けいおんの２期", total: 313, started: 313, mature: 91 },
    ],
    words: [
      { word: "支給", reading: "しきゅう", meaning: "payment", lapses: 8 },
      { word: "しかも", reading: "しかも", meaning: "moreover", lapses: 1 },
    ],
    ...extra,
  };
}

async function start(answer: Response): Promise<void> {
  net.on((u) => u.pathname === "/api/study", answer);
  mountFixture("study-stats");
  await runScript(() => import("../../src/scripts/study-stats"));
}

const answer = (s: AnkiStats | null) => json({ stats: s, pushedAt: s && Date.parse("2026-12-25T12:00:00Z") });
const root = () => document.querySelector<HTMLElement>("[data-study-stats]");
const tile = (stat: string) => root()!.querySelector<HTMLElement>(`.ms-tile[data-stat="${stat}"]`);
const tileText = (stat: string) => [$(".ms-value", tile(stat)!).textContent, $(".ms-label", tile(stat)!).textContent];

describe("the study stats", () => {
  it("fills the headline numbers", async () => {
    await start(answer(stats()));
    expect(root()!.hasAttribute("aria-busy")).toBe(false);
    expect(tileText("reviews")).toEqual(["19,818", "reviews since Jun 2023"]);
    expect(tileText("hours")).toEqual(["46", "hours of flashcards"]);
    expect(tileText("busiest")).toEqual(["1,321", "reviews on my busiest day, Jun 29, 2023"]);
    expect(tileText("started")).toEqual(["1,777", "cards started, of 2,452 in these decks"]);
    expect(tileText("mature")).toEqual(["948", "cards mature"]);
    expect(tileText("retention")).toEqual(["82%", "of reviews remembered in the last year"]);
    expect($(".ms-note").textContent).toBe("Studied on 66 days · Last synced from Anki on Dec 25, 2026");
  });

  it("draws each deck's split, named by its last part", async () => {
    await start(answer(stats()));
    const [n3, keion] = document.querySelectorAll<HTMLElement>(".st-deck");
    expect($(".st-deck-name", n3).textContent).toBe("N3単語");
    expect($(".st-deck-share", n3).textContent).toBe("68% started");
    expect([...n3.querySelectorAll(".st-key")].map((k) => k.textContent)).toEqual(["857 mature", "607 still learning", "675 not started"]);
    expect([...n3.querySelectorAll<HTMLElement>(".st-part")].map((p) => p.style.flexGrow)).toEqual(["857", "607", "675"]);
    expect($(".st-deck-name", keion).textContent).toBe("けいおんの２期");
    expect($(".st-deck-share", keion).textContent).toBe("100% started");
    // nothing left to start: no sliver for it.
    expect(keion.querySelectorAll(".st-part")).toHaveLength(2);
  });

  it("says 100% started only when every card is", async () => {
    await start(answer(stats({ decks: [{ name: "あずまんが大王", total: 219, started: 218, mature: 27 }] })));
    expect($(".st-deck-share").textContent).toBe("99% started");
  });

  it("lists the forgotten words, with a reading only where it adds one", async () => {
    await start(answer(stats()));
    const [kanji, kana] = document.querySelectorAll<HTMLElement>(".st-word");
    expect([...kanji.children].map((c) => c.textContent)).toEqual(["支給", "しきゅう", "payment", "8 times"]);
    expect($(".st-word-ja", kanji).lang).toBe("ja");
    expect([...kana.children].map((c) => c.textContent)).toEqual(["しかも", "moreover", "1 time"]);
  });

  it("drops the cards and tiles it has nothing for", async () => {
    await start(answer(stats({ decks: [], words: [], busiest: null, retention: { reviews: 0, passed: 0 } })));
    for (const stat of ["started", "mature", "busiest", "retention"]) expect(tile(stat)).toBeNull();
    expect(tile("reviews")).not.toBeNull();
    expect(document.querySelector(".st-decks")).toBeNull();
    expect(document.querySelector(".st-words")).toBeNull();
  });

  it("shows markup in a word as text", async () => {
    await start(answer(stats({ words: [{ word: "<img src=x>", reading: "", meaning: "<b>m</b>", lapses: 2 }] })));
    expect(document.querySelector(".st-word img, .st-word b")).toBeNull();
  });

  it.each([
    ["no stats were pushed yet", () => answer(null)],
    ["there are no reviews", () => answer(stats({ reviews: 0 }))],
    ["the endpoint fails", () => json({ stats: null, pushedAt: null, error: "nope" }, 500)],
  ])("removes itself when %s", async (_, response) => {
    await start(response());
    expect(root()).toBeNull();
  });
});
