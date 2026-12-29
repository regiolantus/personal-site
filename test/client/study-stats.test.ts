// the /study stats (src/scripts/study-stats.ts) on the rendered StudyStats
// component, fed faked /api/study answers.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AnkiStats } from "../../src/types/anki";
import { json, mockFetch, type FetchMock } from "../helpers/fetch";
import { $, mountFixture, runScript } from "./dom";

let net: FetchMock;
/** happy-dom has no document.fonts. this one has every character but 罹 in oyatsupokke. */
const loadFont = vi.fn(async (font: string, text: string) => (font.includes("Oyatsupokke") && text.includes("罹") ? [] : [{}]));
beforeEach(() => {
  net = mockFetch();
  loadFont.mockReset();
  Object.defineProperty(document, "fonts", { configurable: true, value: { load: loadFont } });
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
    expect($(".st-deck-share", n3).textContent).toBe("40% mature");
    expect([...n3.querySelectorAll(".st-key")].map((k) => k.textContent)).toEqual(["857 mature", "607 still learning", "675 not started"]);
    expect([...n3.querySelectorAll<HTMLElement>(".st-part")].map((p) => p.style.flexGrow)).toEqual(["857", "607", "675"]);
    expect($(".st-deck-name", keion).textContent).toBe("けいおんの２期");
    expect($(".st-deck-share", keion).textContent).toBe("29% mature");
    // nothing left to start: no sliver for it.
    expect(keion.querySelectorAll(".st-part")).toHaveLength(2);
  });

  it("says 100% mature only when every card is", async () => {
    await start(answer(stats({ decks: [{ name: "あずまんが大王", total: 219, started: 219, mature: 218 }] })));
    expect($(".st-deck-share").textContent).toBe("99% mature");
  });

  it("makes a card per forgotten word, with a reading only where it adds one", async () => {
    await start(answer(stats()));
    const [kanji, kana] = document.querySelectorAll<HTMLElement>(".st-word");
    const face = (card: HTMLElement, side: string) => [...$(side, card).children].map((c) => c.textContent);
    expect(document.querySelectorAll(".st-word")).toHaveLength(2);
    expect(face(kanji, ".st-front")).toEqual(["支給", "forgot 8 times"]);
    expect(face(kanji, ".st-back")).toEqual(["支給", "しきゅう", "payment"]);
    expect($(".st-word-ja", kanji).lang).toBe("ja");
    expect(face(kana, ".st-front")).toEqual(["しかも", "forgot 1 time"]);
    expect(face(kana, ".st-back")).toEqual(["しかも", "moreover"]);
  });

  it("flips one card at a time and back, and says the side shown", async () => {
    await start(answer(stats()));
    const [first, second] = document.querySelectorAll<HTMLButtonElement>("button.st-flip");
    const said = () => $(".st-words [role=status]").textContent!.trim();
    expect(first.hasAttribute("data-flipped")).toBe(false);
    first.click();
    expect(first.hasAttribute("data-flipped")).toBe(true);
    expect(second.hasAttribute("data-flipped")).toBe(false);
    expect(said()).toBe("支給 しきゅう payment");
    first.click();
    expect(first.hasAttribute("data-flipped")).toBe(false);
    expect(said()).toBe("支給 forgot 8 times");
  });

  const cards = () => [...document.querySelectorAll<HTMLButtonElement>(".st-word-list button.st-flip")];
  const front = (card: HTMLElement) => $(".st-front .st-word-ja", card).textContent;
  const cat = { word: "猫", reading: "ねこ", meaning: "cat", lapses: 3 };
  const dog = { word: "犬", reading: "いぬ", meaning: "dog", lapses: 0 };

  it("sorts the words into piles, one shown at a time", async () => {
    await start(answer(stats({ stuck: [cat], newest: [dog] })));
    const tabs = [...document.querySelectorAll<HTMLButtonElement>(".st-tabs button")];
    const pressed = () => tabs.map((t) => t.getAttribute("aria-pressed"));
    expect($(".st-tabs").hidden).toBe(false);
    expect(tabs.map((t) => t.textContent)).toEqual(["I keep forgetting", "Finally stuck", "Newest"]);
    expect(pressed()).toEqual(["true", "false", "false"]);
    expect($(".st-quiz-start").hidden).toBe(false);

    tabs[2].click();
    expect(pressed()).toEqual(["false", "false", "true"]);
    expect(cards().map(front)).toEqual(["犬"]);
    // never forgotten: nothing to say about it.
    expect(document.querySelector(".st-word-lapses")).toBeNull();
    expect($(".st-quiz-start").hidden).toBe(true);
  });

  it("loads every pile's fonts at the start, so a tab click loads none", async () => {
    const rare = { word: "罹る", reading: "かかる", meaning: "to catch (an illness)", lapses: 7 };
    await start(answer(stats({ stuck: [cat], newest: [dog, rare] })));
    const asked = (family: string) => loadFont.mock.calls.filter(([font]) => font.includes(family)).map(([, text]) => text);
    // the words of the piles not shown yet, and their readings.
    expect(asked("Oyatsupokke")).toEqual(expect.arrayContaining([..."支給猫ねこ犬いぬ罹"]));
    // the second face only for what the first lacks.
    expect(asked("Yomogi")).toEqual(["罹"]);

    loadFont.mockClear();
    document.querySelectorAll<HTMLButtonElement>(".st-tabs button")[2].click();
    expect(loadFont).not.toHaveBeenCalled();
  });

  it("shows the words even when the fonts fail to load", async () => {
    loadFont.mockRejectedValue(new Error("offline"));
    await start(answer(stats()));
    expect(cards().map(front)).toEqual(["支給", "しかも"]);
  });

  it("turns a card without motion when less of it is wanted", async () => {
    await start(answer(stats()));
    const animate = vi.fn();
    const card = cards()[0];
    card.animate = animate;
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduce") }));
    card.click();
    vi.unstubAllGlobals();
    expect(card.hasAttribute("data-flipped")).toBe(true);
    expect(animate).not.toHaveBeenCalled();
  });

  it("has no tabs with only one pile, as from an older add-on", async () => {
    await start(answer(stats()));
    expect($(".st-tabs").hidden).toBe(true);
    expect($("#st-words-title").textContent).toBe("Words I keep forgetting");
  });

  it("offers no quiz without forgotten words", async () => {
    await start(answer(stats({ words: [], newest: [dog] })));
    expect($(".st-quiz-start").hidden).toBe(true);
    expect(cards().map(front)).toEqual(["犬"]);
  });

  it("quizzes on every forgotten word once and keeps score", async () => {
    await start(answer(stats()));
    $(".st-quiz-start").click();
    const card = () => $<HTMLButtonElement>(".st-quiz button.st-flip");
    const [missed, knew] = document.querySelectorAll<HTMLButtonElement>(".st-quiz-answers button");
    expect($(".st-quiz").hidden).toBe(false);
    expect($(".st-word-list").hidden).toBe(true);

    const asked = [front(card())];
    expect($(".st-quiz-at").textContent).toMatch(/^1 of 2\./);
    expect([missed.disabled, knew.disabled]).toEqual([true, true]);
    card().click();
    expect([missed.disabled, knew.disabled]).toEqual([false, false]);
    knew.click();
    asked.push(front(card()));
    expect(knew.disabled).toBe(true);
    card().click();
    missed.click();
    expect(asked.sort()).toEqual(["しかも", "支給"].sort());
    expect($(".st-quiz-at").textContent).toBe("You knew 1 of 2.");
    expect($(".st-quiz-answers").hidden).toBe(true);

    $(".st-quiz-again").click();
    expect($(".st-quiz-at").textContent).toMatch(/^1 of 2\./);
    $(".st-quiz-stop").click();
    expect($(".st-quiz").hidden).toBe(true);
    expect($(".st-word-list").hidden).toBe(false);
  });

  it("says how many cards are left in the first deck with any, and when they get started", async () => {
    const done = { name: "Done", total: 5, started: 5, mature: 1, recent: 5 };
    // 675 left at 300 in 30 days: 68 days after dec 25.
    await start(answer(stats({ decks: [done, { ...stats().decks[0], recent: 300 }] })));
    expect($("#st-goal-title").textContent).toBe("675 cards to go until I've started all of N3単語");
    expect($(".st-goal-pace").hidden).toBe(false);
    expect($(".st-goal-pace").textContent).toBe("At about 10 new cards a day, that's around March 2027.");
  });

  it.each([
    ["no recent pace", 0],
    ["an older add-on", undefined],
    ["a finish over two years off", 27],
  ])("names no month with %s", async (_, recent) => {
    await start(answer(stats({ decks: [{ ...stats().decks[0], recent }] })));
    expect($("#st-goal-title").textContent).toMatch(/^675 cards/);
    expect($(".st-goal-pace").hidden).toBe(true);
  });

  it("drops the goal when every card is started", async () => {
    await start(answer(stats({ decks: [{ name: "Done", total: 5, started: 5, mature: 1 }] })));
    expect(document.querySelector(".st-goal")).toBeNull();
  });

  it("draws a square per kanji, blank until started, and counts each shade", async () => {
    await start(answer(stats({ kanji: { chars: "支給重未", levels: "4410" } })));
    const squares = [...document.querySelectorAll<HTMLElement>(".st-square")];
    expect(squares.map((s) => [s.textContent, s.dataset.level])).toEqual([["支", "4"], ["給", "4"], ["重", "1"], ["", "0"]]);
    expect($(".st-kanji .ms-sub").textContent).toBe("I've started 3 of 4. The darker the square, the longer I can go between reviews.");
    expect([...document.querySelectorAll(".st-wall-key .st-key")].map((k) => k.textContent)).toEqual([
      "2 long-term",
      "0 mature",
      "0 learning",
      "1 reviewing often",
      "1 not started",
    ]);
    const zoom = $(".st-wall-zoom");
    zoom.click();
    expect([zoom.getAttribute("aria-pressed"), $(".st-wall").hasAttribute("data-close")]).toEqual(["true", true]);
  });

  it("drops the wall when no kanji were sent", async () => {
    await start(answer(stats()));
    expect(document.querySelector(".st-kanji")).toBeNull();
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
