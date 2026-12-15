// the taste score and artist lists (src/scripts/taste-match.ts).
import { describe, expect, it } from "vitest";
import { artistKey, matchLabel, matchTaste } from "../../src/scripts/taste-match";

const mine = [
  { name: "Polkadot Stingray", listens: 900 },
  { name: "Radiohead", listens: 300 },
  { name: "Zutomayo", listens: 120 },
];

describe("artistKey", () => {
  it("ignores case, spacing and full-width forms", () => {
    expect(artistKey("  ＲＡＤＩＯＨＥＡＤ ")).toBe("radiohead");
    expect(artistKey("Polkadot   Stingray")).toBe(artistKey("polkadot stingray"));
  });

  it("keeps kana with and without voicing marks apart", () => {
    expect(artistKey("ガ")).not.toBe(artistKey("カ"));
  });
});

describe("matchTaste", () => {
  it("scores identical lists 1 and lists with nothing shared 0", () => {
    expect(matchTaste(mine, mine).score).toBeCloseTo(1);
    expect(matchTaste(mine, [{ name: "Taylor Swift", listens: 50 }]).score).toBe(0);
  });

  it("scores lists of different sizes by proportion, not totals", () => {
    const scaled = mine.map((a) => ({ ...a, listens: a.listens * 3 }));
    expect(matchTaste(mine, scaled).score).toBeGreaterThan(0.95);
  });

  it("splits artists into shared, mine only and theirs only", () => {
    const theirs = [
      { name: "radiohead", listens: 40 },
      { name: "Taylor Swift", listens: 500 },
      { name: "Polkadot Stingray", listens: 10 },
    ];
    const match = matchTaste(mine, theirs);
    expect(match.shared).toEqual([
      // loved by both beats loved by one: 300 and 40 outrank 900 and 10.
      { name: "Radiohead", mine: 300, theirs: 40 },
      { name: "Polkadot Stingray", mine: 900, theirs: 10 },
    ]);
    expect(match.onlyMine).toEqual([{ name: "Zutomayo", listens: 120 }]);
    expect(match.onlyTheirs).toEqual([{ name: "Taylor Swift", listens: 500 }]);
    expect(match.score).toBeGreaterThan(0);
    expect(match.score).toBeLessThan(1);
  });

  it("adds up two spellings of one artist and drops empty entries", () => {
    const match = matchTaste(
      [
        { name: "Radiohead", listens: 2 },
        { name: "RADIOHEAD", listens: 3 },
        { name: " ", listens: 9 },
        { name: "Nobody", listens: 0 },
      ],
      [{ name: "radiohead", listens: 1 }]
    );
    expect(match.shared).toEqual([{ name: "Radiohead", mine: 5, theirs: 1 }]);
    expect(match.onlyMine).toEqual([]);
    expect(match.score).toBeCloseTo(1);
  });

  it("does not change the lists it is given", () => {
    const list = [
      { name: "A", listens: 1 },
      { name: "a", listens: 1 },
    ];
    matchTaste(list, list);
    expect(list).toEqual([
      { name: "A", listens: 1 },
      { name: "a", listens: 1 },
    ]);
  });

  it("scores 0 when either list is empty", () => {
    expect(matchTaste([], mine).score).toBe(0);
  });
});

describe("matchLabel", () => {
  it.each([
    [1, "One shared brain cell (musical)"],
    [0.8, "One shared brain cell (musical)"],
    [0.795, "One shared brain cell (musical)"],
    [0.79, "Co-DJs"],
    [0.6, "Co-DJs"],
    [0.45, "Aux privileges granted"],
    [0.2, "Aux on probation"],
    [0.19, "Banned from the aux"],
    [0, "Banned from the aux"],
  ])("calls %s %s", (score, label) => {
    expect(matchLabel(score)).toBe(label);
  });
});
